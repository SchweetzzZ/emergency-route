import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common"
import { EnqueueOptions, JobHandler, JobName, JobQueue } from "../messaging.types"

/**
 * Implementação em memória, só para desenvolvimento e testes (JOB_QUEUE_DRIVER=memory).
 * Atrasos viram setTimeout; nada sobrevive a um restart.
 */
@Injectable()
export class InMemoryJobQueue implements JobQueue, OnModuleDestroy {
    private readonly logger = new Logger(InMemoryJobQueue.name)
    private readonly handlers = new Map<JobName, JobHandler<any>>()
    private readonly pending = new Map<JobName, unknown[]>()
    private readonly timers = new Set<NodeJS.Timeout>()

    async enqueue<T>(job: JobName, data: T, opts: EnqueueOptions = {}): Promise<void> {
        const timer = setTimeout(() => {
            this.timers.delete(timer)
            void this.run(job, data)
        }, opts.delayMs ?? 0)
        this.timers.add(timer)
    }

    async process<T>(job: JobName, handler: JobHandler<T>): Promise<void> {
        this.handlers.set(job, handler as JobHandler<any>)
        const waiting = this.pending.get(job) ?? []
        this.pending.delete(job)
        for (const data of waiting) void this.run(job, data)
    }

    onModuleDestroy() {
        for (const timer of this.timers) clearTimeout(timer)
        this.timers.clear()
    }

    private async run(job: JobName, data: unknown) {
        const handler = this.handlers.get(job)
        if (!handler) {
            this.pending.set(job, [...(this.pending.get(job) ?? []), data])
            return
        }
        try {
            await handler(data)
        } catch (err: any) {
            this.logger.error(`Tarefa ${job} falhou: ${err?.message ?? err}`)
        }
    }
}
