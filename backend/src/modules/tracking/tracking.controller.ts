import { Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiParam, ApiQuery, ApiResponse } from "@nestjs/swagger";
import { TrackingService } from "./tracking.service";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { PermissionGuard } from "../common/guards/permissions.guard";
import { Permissions } from "../common/decorators/permission.decorator";
import { PERMISSIONS } from "../common/enums/permissions.enum";

@ApiTags("Rastreamento e Telemetria (GPS)")
@Controller("tracking")
// Localização é dado pessoal: toda rota daqui exige tracking:read (só ADMIN por enquanto).
@UseGuards(JwtAuthGuard, PermissionGuard)
@Permissions(PERMISSIONS.tracking.read)
export class TrackingController {
    constructor(private readonly trackingService: TrackingService) { }

    @Post("device-token/:vehiculeId")
    @Permissions(PERMISSIONS.tracking.manageDevices)
    @ApiOperation({ summary: "Gerar token JWT de dispositivo para GPS embarcado" })
    @ApiParam({ name: "vehiculeId", description: "UUID do veículo" })
    async createDeviceToken(@Param("vehiculeId", ParseUUIDPipe) vehiculeId: string) {
        return this.trackingService.createDeviceToken(vehiculeId);
    }

    @Get("history/:vehiculeId")
    @ApiOperation({ summary: "Histórico recente de localizações do veículo (do Redis)" })
    @ApiParam({ name: "vehiculeId", description: "UUID do veículo" })
    async getHistory(@Param("vehiculeId", ParseUUIDPipe) vehiculeId: string) {
        return this.trackingService.getHistory(vehiculeId);
    }

    @Get("current/:vehiculeId")
    @ApiOperation({ summary: "Localização atual em tempo real do veículo" })
    @ApiParam({ name: "vehiculeId", description: "UUID do veículo" })
    async getCurrentLocation(@Param("vehiculeId", ParseUUIDPipe) vehiculeId: string) {
        return this.trackingService.getCurrentLocation(vehiculeId);
    }

    @Get("stats/:vehiculeId")
    @ApiOperation({ summary: "Estatísticas de telemetria do veículo (velocidade média, total de pontos)" })
    @ApiParam({ name: "vehiculeId", description: "UUID do veículo" })
    async getStats(@Param("vehiculeId", ParseUUIDPipe) vehiculeId: string) {
        return this.trackingService.getStats(vehiculeId);
    }

    @Get("telemetry/:vehiculeId")
    @ApiOperation({ summary: "Histórico de telemetria detalhado (Prisma)" })
    @ApiParam({ name: "vehiculeId", description: "UUID do veículo" })
    @ApiQuery({ name: "hours", required: false, description: "Quantidade de horas para trás (padrão: 2)", example: "2" })
    async getTelemetryHistory(@Param("vehiculeId", ParseUUIDPipe) vehiculeId: string, @Query("hours") hours?: string) {
        const parsedHours = hours ? Number.parseInt(hours, 10) : 2;
        return this.trackingService.getTelemetryHistory(vehiculeId, Number.isNaN(parsedHours) ? 2 : parsedHours);
    }
}
