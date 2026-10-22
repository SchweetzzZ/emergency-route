import { Inject, Injectable, OnModuleInit } from "@nestjs/common"
import { DispatchAcceptTimeoutJob, DispatchNotifyJob, JOBS, JOB_QUEUE } from "../messaging/messaging.types"
import type { JobQueue } from "../messaging/messaging.types"
import { RealtimeService } from "../realtime/realtime.service"
import { DispatchService } from "./dispatch.service"

/** Tarefas do despacho processadas pela fila (RabbitMQ). Substitui o antigo RabbitMQConsumer. */
@Injectable()
export class DispatchJobsWorker implements OnModuleInit {
    constructor(
        @Inject(JOB_QUEUE) private readonly jobs: JobQueue,
        private readonly realtime: RealtimeService,
        private readonly dispatch: DispatchService,
    ) { }

    async onModuleInit() {
        await this.jobs.process<DispatchNotifyJob>(JOBS.DISPATCH_NOTIFY, async (data) => {
            this.realtime.notifyDispatchAssigned(data)
        })

        await this.jobs.process<DispatchAcceptTimeoutJob>(JOBS.DISPATCH_ACCEPT_TIMEOUT, async (data) => {
            await this.dispatch.expireIfNotAccepted(data.assignmentId)
        })
    }
}
