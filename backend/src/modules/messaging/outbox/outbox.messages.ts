import { JOBS, JobName, TOPICS, Topic } from "../messaging.types"

export type OutboxDraft =
    | { kind: "EVENT"; destination: Topic; key?: string; payload: Record<string, unknown> }
    | { kind: "JOB"; destination: JobName; payload: Record<string, unknown>; delayMs?: number }

/** Evento de auditoria (vai para o Kafka). */
export const auditEvent = (eventType: string, payload: Record<string, unknown>): OutboxDraft => ({
    kind: "EVENT",
    destination: TOPICS.AUDIT,
    payload: { eventType, payload, occurredAt: new Date().toISOString() },
})

/** Tarefa (vai para o RabbitMQ), opcionalmente agendada. */
export const job = (name: JobName, data: Record<string, unknown>, delayMs?: number): OutboxDraft => ({
    kind: "JOB",
    destination: name,
    payload: data,
    delayMs,
})

export { JOBS, TOPICS }
