import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common"
import * as amqp from "amqplib"
import { env } from "../../../config/env"
import { EnqueueOptions, JobHandler, JobName, JobQueue } from "../messaging.types"

type Connection = Awaited<ReturnType<typeof amqp.connect>>

const MAX_ATTEMPTS = 3
const RETRY_DELAY_MS = 5_000

/**
 * JobQueue sobre RabbitMQ. Para cada tarefa "X" existem três filas:
 *   X        → fila de trabalho (consumida pela API)
 *   X.delay  → sem consumidor; a mensagem espera o TTL e volta para X (tarefas agendadas e novas tentativas)
 *   X.dlq    → tarefas que falharam MAX_ATTEMPTS vezes, para inspecionar no painel do RabbitMQ
 * Usa confirm channel: enqueue só resolve depois que o broker confirmou a gravação.
 * Se a conexão cair, reconecta sozinho e volta a consumir.
 *
 * Limitação conhecida: o TTL por mensagem só expira na frente da fila, então uma nova
 * tentativa pode esperar atrás de uma tarefa agendada mais longa. Para este volume, aceitável.
 */
@Injectable()
export class RabbitJobQueue implements JobQueue, OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(RabbitJobQueue.name)
    private connection?: Connection
    private channel?: amqp.ConfirmChannel
    private readonly handlers = new Map<JobName, JobHandler<any>>()
    private readonly asserted = new Set<string>()
    private closing = false
    private reconnectTimer?: NodeJS.Timeout

    async onModuleInit() {
        // Não bloqueia a subida da API: se o RabbitMQ estiver fora, o outbox segura as tarefas.
        void this.connect()
    }

    async onModuleDestroy() {
        this.closing = true
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
        await this.connection?.close().catch(() => undefined)
    }

    async enqueue<T>(job: JobName, data: T, opts: EnqueueOptions = {}): Promise<void> {
        const ch = this.channel
        if (!ch) throw new Error("RabbitMQ indisponível")
        await this.assertJob(ch, job)

        const body = Buffer.from(JSON.stringify(data))
        const props: amqp.Options.Publish = {
            persistent: true,
            contentType: "application/json",
            messageId: opts.id,
            headers: { "x-attempt": 0 },
        }

        if (opts.delayMs && opts.delayMs > 0) {
            ch.sendToQueue(`${job}.delay`, body, { ...props, expiration: String(opts.delayMs) })
        } else {
            ch.sendToQueue(job, body, props)
        }
        await ch.waitForConfirms()
    }

    async process<T>(job: JobName, handler: JobHandler<T>): Promise<void> {
        this.handlers.set(job, handler as JobHandler<any>)
        if (this.channel) await this.consume(this.channel, job)
    }

    private async connect(attempt = 1): Promise<void> {
        try {
            const connection = await amqp.connect(env().RABBITMQ_URL)
            connection.on("error", (err) => this.logger.error(`Erro na conexão RabbitMQ: ${err.message}`))
            connection.on("close", () => {
                this.channel = undefined
                if (!this.closing) {
                    this.logger.warn("Conexão RabbitMQ caiu; reconectando...")
                    this.scheduleReconnect(1)
                }
            })

            const channel = await connection.createConfirmChannel()
            await channel.prefetch(10)
            this.connection = connection
            this.channel = channel
            this.asserted.clear()

            for (const job of this.handlers.keys()) await this.consume(channel, job)
            this.logger.log("RabbitMQ conectado")
        } catch (err: any) {
            this.logger.warn(`RabbitMQ indisponível (tentativa ${attempt}): ${err?.message ?? err}`)
            this.scheduleReconnect(attempt + 1)
        }
    }

    private scheduleReconnect(attempt: number) {
        if (this.closing) return
        const delay = Math.min(attempt * 2_000, 30_000)
        this.reconnectTimer = setTimeout(() => void this.connect(attempt), delay)
    }

    private async assertJob(ch: amqp.Channel, job: string) {
        if (this.asserted.has(job)) return
        await ch.assertQueue(`${job}.dlq`, { durable: true })
        await ch.assertQueue(job, { durable: true, deadLetterExchange: "", deadLetterRoutingKey: `${job}.dlq` })
        await ch.assertQueue(`${job}.delay`, { durable: true, deadLetterExchange: "", deadLetterRoutingKey: job })
        this.asserted.add(job)
    }

    private async consume(ch: amqp.ConfirmChannel, job: JobName) {
        await this.assertJob(ch, job)
        await ch.consume(job, async (msg) => {
            if (!msg) return
            const attempt = Number(msg.properties.headers?.["x-attempt"] ?? 0)
            try {
                const data = JSON.parse(msg.content.toString())
                await this.handlers.get(job)!(data)
                ch.ack(msg)
            } catch (err: any) {
                this.logger.error(`Tarefa ${job} falhou (tentativa ${attempt + 1}/${MAX_ATTEMPTS}): ${err?.message ?? err}`)
                if (attempt + 1 < MAX_ATTEMPTS) {
                    ch.sendToQueue(`${job}.delay`, msg.content, {
                        persistent: true,
                        contentType: "application/json",
                        messageId: msg.properties.messageId,
                        headers: { ...msg.properties.headers, "x-attempt": attempt + 1 },
                        expiration: String(RETRY_DELAY_MS * (attempt + 1)),
                    })
                    await ch.waitForConfirms()
                    ch.ack(msg)
                } else {
                    // Sem requeue: o dead-letter da fila manda para X.dlq.
                    ch.nack(msg, false, false)
                }
            }
        })
    }
}
