import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy, OnModuleInit } from "@nestjs/common"
import { Consumer, Kafka, KafkaMessage, Producer, logLevel } from "kafkajs"
import { env } from "../../../config/env"
import { BusMessage, EventBus, EventHandler, TOPICS, Topic } from "../messaging.types"

type Subscription = { handler: EventHandler<any>; fromBeginning: boolean }

const dlqOf = (topic: string) => `${topic}.dlq`

/**
 * EventBus sobre Kafka.
 * - publish: acks=-1, chave = partição (mantém a ordem por unidade).
 * - Cada groupId vira um consumer group; mensagens inválidas ou que falham
 *   vão para "<tópico>.dlq" em vez de travar o consumo de todo mundo.
 */
@Injectable()
export class KafkaEventBus implements EventBus, OnModuleInit, OnApplicationBootstrap, OnModuleDestroy {
    private readonly logger = new Logger(KafkaEventBus.name)
    private readonly kafka: Kafka
    private readonly producer: Producer
    private readonly groups = new Map<string, Map<Topic, Subscription>>()
    private readonly consumers: Consumer[] = []
    private started = false

    constructor() {
        this.kafka = new Kafka({
            clientId: "emergency-api",
            brokers: env().KAFKA_BROKER.split(",").map((b) => b.trim()),
            logLevel: logLevel.WARN,
            retry: { initialRetryTime: 300, retries: 10, factor: 2, maxRetryTime: 30_000 },
            requestTimeout: 30_000,
        })
        this.producer = this.kafka.producer()
    }

    async onModuleInit() {
        await this.producer.connect()
        const admin = this.kafka.admin()
        await admin.connect()
        try {
            const topics = Object.values(TOPICS).flatMap((t) => [t, dlqOf(t)])
            await admin.createTopics({
                waitForLeaders: true,
                topics: topics.map((topic) => ({ topic, numPartitions: 1, replicationFactor: 1 })),
            })
        } finally {
            await admin.disconnect()
        }
        this.logger.log("Kafka conectado")
    }

    async publish<T>(topic: Topic, message: BusMessage<T>): Promise<void> {
        await this.producer.send({
            topic,
            acks: -1,
            messages: [{
                key: message.key,
                value: JSON.stringify(message.payload),
                headers: message.id ? { "event-id": message.id } : undefined,
            }],
        })
    }

    async subscribe<T>(topic: Topic, groupId: string, handler: EventHandler<T>, opts: { fromBeginning?: boolean } = {}) {
        if (this.started) throw new Error("subscribe() deve ser chamado no onModuleInit")
        if (!this.groups.has(groupId)) this.groups.set(groupId, new Map())
        this.groups.get(groupId)!.set(topic, { handler, fromBeginning: opts.fromBeginning ?? false })
    }

    async onApplicationBootstrap() {
        this.started = true
        for (const [groupId, topics] of this.groups) {
            const consumer = this.kafka.consumer({ groupId })
            await consumer.connect()
            for (const [topic, sub] of topics) {
                await consumer.subscribe({ topic, fromBeginning: sub.fromBeginning })
            }
            await consumer.run({
                eachMessage: async ({ topic, message }) => {
                    const sub = topics.get(topic as Topic)
                    if (!sub) return
                    await this.deliver(topic, message, sub)
                },
            })
            this.consumers.push(consumer)
            this.logger.log(`Consumidor "${groupId}" lendo ${[...topics.keys()].join(", ")}`)
        }
    }

    async onModuleDestroy() {
        await Promise.allSettled(this.consumers.map((c) => c.disconnect()))
        await this.producer.disconnect()
    }

    private async deliver(topic: string, message: KafkaMessage, sub: Subscription) {
        let payload: unknown
        try {
            payload = JSON.parse(message.value?.toString() ?? "null")
        } catch {
            await this.toDlq(topic, message, "invalid-json")
            return
        }

        try {
            const id = message.headers?.["event-id"]?.toString()
            await sub.handler(payload, { id, topic })
        } catch (err: any) {
            this.logger.error(`Falha ao processar ${topic}: ${err?.message ?? err}`)
            await this.toDlq(topic, message, err?.message ?? "handler-error")
        }
    }

    private async toDlq(topic: string, message: KafkaMessage, reason: string) {
        await this.producer.send({
            topic: dlqOf(topic),
            messages: [{
                key: message.key,
                value: message.value,
                headers: { ...message.headers, "dlq-reason": reason.slice(0, 500) },
            }],
        })
    }
}
