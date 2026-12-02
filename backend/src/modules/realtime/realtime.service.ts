import { Inject, Logger } from "@nestjs/common";
import {
    ConnectedSocket,
    MessageBody,
    OnGatewayConnection,
    OnGatewayDisconnect,
    SubscribeMessage,
    WebSocketGateway,
    WebSocketServer,
    WsException,
} from "@nestjs/websockets";
import { Server, Socket } from "socket.io";
import { z } from "zod";
import { TrackingInputDTO, TrackingSchema } from "../tracking/schemas/zod-validation";
import { TokenService } from "../auth/token.service";
import { EVENT_BUS, TOPICS } from "../messaging/messaging.types";
import type { EventBus } from "../messaging/messaging.types";
import { PERMISSIONS, Permission, hasPermission, permissionsForRole } from "../common/enums/permissions.enum";
import { corsOrigins } from "../../config/env";

type TrackerSocketData = {
    type: "tracking-device";
    vehiculeId: string;
};

type DashboardSocketData = {
    type: "user";
    userId: string;
    email: string;
    role: string;
    permissions: Permission[];
};

type SocketAuth = TrackerSocketData | DashboardSocketData;

const vehiculeRoomSchema = z.object({ vehiculeId: z.string().uuid() });
const incidentRoomSchema = z.object({ incidentId: z.string().uuid() });

@WebSocketGateway({
    namespace: "/realtime",
    cors: { origin: corsOrigins(), credentials: true },
    transports: ["websocket"],
})
export class RealtimeService implements OnGatewayConnection, OnGatewayDisconnect {
    private readonly logger = new Logger(RealtimeService.name);

    @WebSocketServer()
    server: Server;

    constructor(
        private readonly tokens: TokenService,
        @Inject(EVENT_BUS) private readonly events: EventBus,
    ) { }

    handleConnection(client: Socket) {
        const suppliedToken = client.handshake.auth?.token || client.handshake.headers.authorization;
        const rawToken = typeof suppliedToken === "string"
            ? suppliedToken.replace(/^Bearer\s+/i, "").trim()
            : undefined;

        if (!rawToken) {
            client.emit("requires_auth", "Autenticação JWT necessária");
            client.disconnect(true);
            return;
        }

        const auth = this.authenticate(rawToken);
        if (!auth) {
            client.emit("requires_auth", "Token JWT inválido ou expirado");
            client.disconnect(true);
            return;
        }
        client.data.auth = auth;
    }

    handleDisconnect(client: Socket) {
        this.logger.debug(`Socket desconectado: ${client.id}`);
    }

    /** Tenta como usuário; se não for, tenta como dispositivo. Segredos diferentes para cada um. */
    private authenticate(token: string): SocketAuth | undefined {
        try {
            const user = this.tokens.verifyUser(token);
            return {
                type: "user",
                userId: user.sub,
                email: user.email,
                role: user.role,
                permissions: permissionsForRole(user.role),
            };
        } catch { /* não é token de usuário */ }

        try {
            const device = this.tokens.verifyDevice(token);
            return { type: "tracking-device", vehiculeId: device.vehiculeId };
        } catch {
            return undefined;
        }
    }

    private requireUser(client: Socket, permission?: Permission): DashboardSocketData {
        const auth = client.data.auth as SocketAuth | undefined;
        if (!auth || auth.type !== "user") {
            throw new WsException("Apenas operadores podem fazer isso.");
        }
        if (permission && !hasPermission(auth, permission)) {
            throw new WsException("Sem permissão para isso.");
        }
        return auth;
    }

    @SubscribeMessage("vehicule_join")
    handleVehiculeJoin(@ConnectedSocket() client: Socket, @MessageBody() payload: unknown) {
        // Localização é dado pessoal: só quem tem tracking:read entra na sala.
        this.requireUser(client, PERMISSIONS.tracking.read);
        const parsed = vehiculeRoomSchema.safeParse(payload);
        if (!parsed.success) throw new WsException("vehiculeId inválido.");
        client.join(`vehicule:${parsed.data.vehiculeId}`);
    }

    @SubscribeMessage("vehicule_leave")
    handleVehiculeLeave(@ConnectedSocket() client: Socket, @MessageBody() payload: unknown) {
        const parsed = vehiculeRoomSchema.safeParse(payload);
        if (parsed.success) client.leave(`vehicule:${parsed.data.vehiculeId}`);
    }

    @SubscribeMessage("incident_join")
    handleIncidentJoin(@ConnectedSocket() client: Socket, @MessageBody() payload: unknown) {
        this.requireUser(client, PERMISSIONS.incident.read);
        const parsed = incidentRoomSchema.safeParse(payload);
        if (!parsed.success) throw new WsException("incidentId inválido.");
        client.join(`incident:${parsed.data.incidentId}`);
    }

    @SubscribeMessage("incident_leave")
    handleIncidentLeave(@ConnectedSocket() client: Socket, @MessageBody() payload: unknown) {
        const parsed = incidentRoomSchema.safeParse(payload);
        if (parsed.success) client.leave(`incident:${parsed.data.incidentId}`);
    }

    @SubscribeMessage("location.update")
    async handleLocationUpdate(@ConnectedSocket() client: Socket, @MessageBody() payload: unknown) {
        const auth = client.data.auth as SocketAuth | undefined;

        // Dispositivos enviam a própria posição; usuários só se puderem gerenciar dispositivos
        // (é o caso das páginas de teste no navegador).
        if (!auth || (auth.type === "user" && !hasPermission(auth, PERMISSIONS.tracking.manageDevices))) {
            throw new WsException("Socket não autorizado para enviar localização.");
        }

        const data = this.parseLocation(payload);

        if (auth.type === "tracking-device" && data.vehiculeId !== auth.vehiculeId) {
            throw new WsException("Este dispositivo não pode atualizar outra viatura.");
        }

        await this.publishLocation(data);

        client.emit("location.accepted", {
            eventId: data.eventId,
            acceptedAt: new Date().toISOString(),
        });
    }

    // Simulador de rota usado pelo painel admin (desenvolvimento).
    @SubscribeMessage("location.simulate")
    async handleSimulatedLocation(@ConnectedSocket() client: Socket, @MessageBody() payload: unknown) {
        this.requireUser(client, PERMISSIONS.tracking.manageDevices);
        await this.publishLocation(this.parseLocation(payload));
    }

    private parseLocation(payload: unknown): TrackingInputDTO {
        const parsed = TrackingSchema.safeParse(payload);
        if (!parsed.success) {
            throw new WsException({
                message: "Payload de localização inválido.",
                issues: parsed.error.issues,
            });
        }
        return parsed.data;
    }

    private publishLocation(data: TrackingInputDTO) {
        // Vai direto para o Kafka (sem outbox): não há transação de banco aqui,
        // e o "location.accepted" só sai depois que o broker confirmou.
        return this.events.publish(TOPICS.LOCATION, { id: data.eventId, key: data.vehiculeId, payload: data });
    }

    emitVehiculeLocationUpdate(
        vehiculeId: string,
        latitude: number,
        longitude: number,
        speed: number | null,
        heading: number | null,
        accuracy: number | null,
        capturedAt: string,
    ) {
        this.server?.to(`vehicule:${vehiculeId}`).emit("vehicule.location.updated", {
            vehiculeId,
            latitude,
            longitude,
            speed,
            heading,
            accuracy,
            capturedAt,
        });
    }

    notifyDispatchAssigned(payload: { vehiculeId: string; incidentId: string; assignmentId: string }) {
        this.server
            ?.to(`vehicule:${payload.vehiculeId}`)
            .to(`incident:${payload.incidentId}`)
            .emit("dispatch_assigned", payload);
    }
}
