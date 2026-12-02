import { Inject, Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { RealtimeService } from "../realtime/realtime.service";
import { EVENT_BUS, TOPICS } from "../messaging/messaging.types";
import type { EventBus } from "../messaging/messaging.types";
import { OutboxService } from "../messaging/outbox/outbox.service";
import { auditEvent } from "../messaging/outbox/outbox.messages";
import { TrackingSchema } from "./schemas/zod-validation";

/**
 * Consumidor do tópico de localização: grava a telemetria, atualiza a posição atual
 * da unidade e avisa o painel em tempo real. (Antes ficava no KafkaConsumer.)
 */
@Injectable()
export class TelemetryIngestService implements OnModuleInit {
    private readonly logger = new Logger(TelemetryIngestService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly realtime: RealtimeService,
        private readonly outbox: OutboxService,
        @Inject(EVENT_BUS) private readonly events: EventBus,
    ) { }

    async onModuleInit() {
        await this.events.subscribe(TOPICS.LOCATION, "telemetry-writer", (payload) => this.handle(payload));
    }

    async handle(raw: unknown) {
        // Valida de novo: o tópico pode receber mensagens de outras fontes.
        const data = TrackingSchema.parse(raw);
        const capturedAt = new Date(data.capturedAt);

        const vehicule = await this.prisma.vehicule.findUnique({
            where: { id: data.vehiculeId },
            select: { id: true, trackingEnable: true },
        });
        if (!vehicule) {
            this.logger.warn(`Posição para unidade inexistente: ${data.vehiculeId}`);
            return;
        }

        // skipDuplicates + clientEventId único: reenvio do mesmo ponto não duplica.
        const inserted = await this.prisma.telemetry.createMany({
            data: [{
                clientEventId: data.eventId,
                vehiculeId: data.vehiculeId,
                latitude: data.latitude,
                longitude: data.longitude,
                speed: data.speed ?? null,
                accuracy: data.accuracy ?? null,
                heading: data.heading ?? null,
                capturedAt,
            }],
            skipDuplicates: true,
        });
        if (inserted.count === 0) return;

        // Só move a posição atual se este ponto for o mais recente (pontos offline chegam atrasados).
        const moved = await this.prisma.$transaction(async (tx) => {
            const updated = await tx.vehicule.updateMany({
                where: {
                    id: data.vehiculeId,
                    OR: [{ lastSeen: null }, { lastSeen: { lte: capturedAt } }],
                },
                data: {
                    latitude: data.latitude,
                    longitude: data.longitude,
                    trackingEnable: true,
                    lastSeen: capturedAt,
                },
            });
            if (updated.count > 0 && !vehicule.trackingEnable) {
                await this.outbox.add(tx, [auditEvent("TRACKING_STARTED", { vehiculeId: data.vehiculeId })]);
            }
            return updated.count > 0;
        });
        if (!moved) return;

        this.realtime.emitVehiculeLocationUpdate(
            data.vehiculeId,
            data.latitude,
            data.longitude,
            data.speed ?? null,
            data.heading ?? null,
            data.accuracy ?? null,
            capturedAt.toISOString(),
        );
    }
}
