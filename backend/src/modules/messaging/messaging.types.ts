/**
 * Contratos de mensageria da aplicação.
 *
 * Os serviços (despacho, rastreio, auditoria) só conhecem estas interfaces.
 * Quem faz o trabalho de verdade é o adapter escolhido no .env:
 *   EventBus  → Kafka (KafkaEventBus) ou memória (InMemoryEventBus, para dev/testes)
 *   JobQueue  → RabbitMQ (RabbitJobQueue) ou memória (InMemoryJobQueue)
 * Trocar por Redis Streams / BullMQ no futuro = escrever um adapter novo, sem mexer nos serviços.
 */

/** Eventos: fatos que já aconteceram, lidos por quantos consumidores quiserem. */
export const TOPICS = {
    AUDIT: "audit-events",
    LOCATION: "location-updates",
} as const
export type Topic = (typeof TOPICS)[keyof typeof TOPICS]

/** Tarefas: trabalho a ser feito uma vez, com nova tentativa e atraso opcional. */
export const JOBS = {
    DISPATCH_NOTIFY: "dispatch.notify",
    DISPATCH_ACCEPT_TIMEOUT: "dispatch.accept-timeout",
} as const
export type JobName = (typeof JOBS)[keyof typeof JOBS]

export type BusMessage<T = unknown> = {
    /** Id único do evento; consumidores usam para ignorar duplicados. */
    id?: string
    /** Chave de partição (ex.: vehiculeId) para manter a ordem por unidade. */
    key?: string
    payload: T
}

export type MessageMeta = { id?: string; topic: string }
export type EventHandler<T = unknown> = (payload: T, meta: MessageMeta) => Promise<void>

export interface EventBus {
    publish<T>(topic: Topic, message: BusMessage<T>): Promise<void>
    /**
     * Registra um consumidor. Chame no onModuleInit: os consumidores começam a ler
     * no onApplicationBootstrap, depois que todos se registraram.
     * Consumidores com groupId diferentes recebem todos os eventos; com o mesmo, dividem.
     */
    subscribe<T>(topic: Topic, groupId: string, handler: EventHandler<T>, opts?: { fromBeginning?: boolean }): Promise<void>
}

export type EnqueueOptions = { delayMs?: number; id?: string }
export type JobHandler<T = unknown> = (data: T) => Promise<void>

export interface JobQueue {
    enqueue<T>(job: JobName, data: T, opts?: EnqueueOptions): Promise<void>
    process<T>(job: JobName, handler: JobHandler<T>): Promise<void>
}

export const EVENT_BUS = Symbol("EVENT_BUS")
export const JOB_QUEUE = Symbol("JOB_QUEUE")

/** Envelope dos eventos de auditoria. */
export type AuditEvent = { eventType: string; payload: Record<string, unknown>; occurredAt: string }

/** Dados das tarefas de despacho. */
export type DispatchNotifyJob = { assignmentId: string; incidentId: string; vehiculeId: string }
export type DispatchAcceptTimeoutJob = { assignmentId: string }
