import { Inject, Injectable, Logger } from "@nestjs/common"
import { Cron, CronExpression, Interval } from "@nestjs/schedule"
import { PrismaService } from "../../prisma/prisma.service"
import { EVENT_BUS, JOB_QUEUE, JobName, Topic } from "../messaging.types"
import type { EventBus, JobQueue } from "../messaging.types"

type OutboxRow = {
    id: string
    kind: "EVENT" | "JOB"
    destination: string
    key: string | null
    payload: Record<string, unknown>
    delayMs: number | null
    attempts: number
}

const BATCH_SIZE = 50
const LEASE_MS = 30_000
const MAX_BACKOFF_MS = 5 * 60_000

/**
 * Lê a tabela OutboxMessage e publica no EventBus/JobQueue.
 * Cada lote é "reservado" por 30 s com FOR UPDATE SKIP LOCKED, então duas instâncias
 * da API não publicam a mesma linha ao mesmo tempo. Se publicar falhar, tenta de novo
 * com espera crescente. Entrega é "pelo menos uma vez": consumidores usam o id para ignorar duplicados.
 */
@Injectable()
export class OutboxRelay {
    private readonly logger = new Logger(OutboxRelay.name)
    private running = false

    constructor(
        private readonly prisma: PrismaService,
        @Inject(EVENT_BUS) private readonly events: EventBus,
        @Inject(JOB_QUEUE) private readonly jobs: JobQueue,
    ) { }

    @Interval(1_000)
    async tick() {
        if (this.running) return
        this.running = true
        try {
            await this.flush()
        } catch (err: any) {
            this.logger.error(`Falha no outbox: ${err?.message ?? err}`)
        } finally {
            this.running = false
        }
    }

    async flush(): Promise<number> {
        const now = new Date()
        const leaseUntil = new Date(now.getTime() + LEASE_MS)

        const rows = await this.prisma.$queryRaw<OutboxRow[]>`
            UPDATE "OutboxMessage" SET "availableAt" = ${leaseUntil}
            WHERE "id" IN (
                SELECT "id" FROM "OutboxMessage"
                WHERE "publishedAt" IS NULL AND "availableAt" <= ${now}
                ORDER BY "createdAt"
                LIMIT ${BATCH_SIZE}
                FOR UPDATE SKIP LOCKED
            )
            RETURNING "id", "kind", "destination", "key", "payload", "delayMs", "attempts"`

        for (const row of rows) {
            try {
                if (row.kind === "EVENT") {
                    await this.events.publish(row.destination as Topic, {
                        id: row.id,
                        key: row.key ?? undefined,
                        payload: row.payload,
                    })
                } else {
                    await this.jobs.enqueue(row.destination as JobName, row.payload, {
                        id: row.id,
                        delayMs: row.delayMs ?? undefined,
                    })
                }
                await this.prisma.outboxMessage.update({
                    where: { id: row.id },
                    data: { publishedAt: new Date(), lastError: null },
                })
            } catch (err: any) {
                const attempts = row.attempts + 1
                const backoff = Math.min(1_000 * 2 ** attempts, MAX_BACKOFF_MS)
                await this.prisma.outboxMessage.update({
                    where: { id: row.id },
                    data: {
                        attempts,
                        lastError: String(err?.message ?? err).slice(0, 1_000),
                        availableAt: new Date(Date.now() + backoff),
                    },
                })
            }
        }
        return rows.length
    }

    /** Apaga mensagens já publicadas há mais de 7 dias. */
    @Cron(CronExpression.EVERY_DAY_AT_3AM)
    async cleanup() {
        const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60_000)
        await this.prisma.outboxMessage.deleteMany({ where: { publishedAt: { lt: cutoff } } })
    }
}
