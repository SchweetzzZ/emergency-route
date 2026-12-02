import { Global, Module } from "@nestjs/common"
import { env } from "../../config/env"
import { EVENT_BUS, JOB_QUEUE } from "./messaging.types"
import { KafkaEventBus } from "./adapters/kafka-event-bus"
import { InMemoryEventBus } from "./adapters/in-memory-event-bus"
import { RabbitJobQueue } from "./adapters/rabbit-job-queue"
import { InMemoryJobQueue } from "./adapters/in-memory-job-queue"
import { OutboxService } from "./outbox/outbox.service"
import { OutboxRelay } from "./outbox/outbox.relay"

/**
 * Escolhe a implementação pelo .env. Só a classe escolhida é instanciada,
 * então com EVENT_BUS_DRIVER=memory a API sobe sem Kafka nenhum.
 */
@Global()
@Module({
    providers: [
        { provide: EVENT_BUS, useClass: env().EVENT_BUS_DRIVER === "memory" ? InMemoryEventBus : KafkaEventBus },
        { provide: JOB_QUEUE, useClass: env().JOB_QUEUE_DRIVER === "memory" ? InMemoryJobQueue : RabbitJobQueue },
        OutboxService,
        OutboxRelay,
    ],
    exports: [EVENT_BUS, JOB_QUEUE, OutboxService],
})
export class MessagingModule { }
