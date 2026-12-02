import { Injectable } from "@nestjs/common"
import { Prisma } from "@prisma/client"
import { OutboxDraft } from "./outbox.messages"

/**
 * Padrão outbox: em vez de publicar no Kafka/RabbitMQ dentro da transação do banco,
 * o serviço grava a mensagem na tabela OutboxMessage NA MESMA transação.
 * Se a transação falhar, a mensagem some junto; se der certo, o OutboxRelay publica depois.
 * Resultado: broker fora do ar não trava o despacho, e nunca se avisa algo que não foi salvo.
 */
@Injectable()
export class OutboxService {
    async add(tx: Prisma.TransactionClient, drafts: OutboxDraft[]) {
        if (drafts.length === 0) return
        const now = new Date()
        await tx.outboxMessage.createMany({
            data: drafts.map((d) => ({
                kind: d.kind,
                destination: d.destination,
                key: d.kind === "EVENT" ? d.key ?? null : null,
                payload: d.payload as Prisma.InputJsonValue,
                delayMs: d.kind === "JOB" ? d.delayMs ?? null : null,
                availableAt: now,
            })),
        })
    }
}
