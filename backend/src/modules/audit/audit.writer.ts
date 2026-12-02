import { Inject, Injectable, OnModuleInit } from "@nestjs/common"
import { Prisma } from "@prisma/client"
import { PrismaService } from "../prisma/prisma.service"
import { AuditEvent, EVENT_BUS, TOPICS } from "../messaging/messaging.types"
import type { EventBus } from "../messaging/messaging.types"

/** Lê o tópico de auditoria e grava no Postgres, ignorando eventos repetidos. */
@Injectable()
export class AuditWriter implements OnModuleInit {
    constructor(
        private readonly prisma: PrismaService,
        @Inject(EVENT_BUS) private readonly events: EventBus,
    ) { }

    async onModuleInit() {
        await this.events.subscribe<AuditEvent>(
            TOPICS.AUDIT,
            "audit-writer",
            (event, meta) => this.write(event, meta.id),
            { fromBeginning: true },
        )
    }

    async write(event: AuditEvent, eventId?: string) {
        if (!event?.eventType) throw new Error("Evento de auditoria sem eventType")
        await this.prisma.auditlog.createMany({
            data: [{
                eventId: eventId ?? null,
                eventType: event.eventType,
                payload: { ...event.payload, occurredAt: event.occurredAt } as Prisma.InputJsonValue,
            }],
            skipDuplicates: true,
        })
    }
}
