import { Injectable } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { PrismaService } from "../prisma/prisma.service";
import { OutboxService } from "../messaging/outbox/outbox.service";
import { auditEvent } from "../messaging/outbox/outbox.messages";

@Injectable()
export class TrackingScheduler {
    constructor(
        private readonly prisma: PrismaService,
        private readonly outbox: OutboxService,
    ) { }

    /** A cada minuto, marca como "sem sinal" quem não envia posição há 5 minutos. */
    @Cron("0 * * * * *")
    async disableInactiveVehicles() {
        const cutoff = new Date(Date.now() - 5 * 60 * 1000);

        await this.prisma.$transaction(async (tx) => {
            const stale = await tx.vehicule.findMany({
                where: { trackingEnable: true, lastSeen: { lt: cutoff } },
                select: { id: true },
            });
            if (stale.length === 0) return;

            const ids = stale.map((v) => v.id);
            await tx.vehicule.updateMany({
                where: { id: { in: ids }, trackingEnable: true, lastSeen: { lt: cutoff } },
                data: { trackingEnable: false },
            });
            await this.outbox.add(tx, ids.map((vehiculeId) => auditEvent("TRACKING_SIGNAL_LOST", { vehiculeId })));
        });
    }
}
