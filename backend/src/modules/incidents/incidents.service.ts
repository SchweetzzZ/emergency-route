import { Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { CreateIncidentDto, UpdateIncidentDto } from "./schemas/incident-zod";

@Injectable()
export class IncidentsService {
    constructor(private prisma: PrismaService) { }

    async createIncident(data: CreateIncidentDto) {
        return this.prisma.incident.create({ data })
    }

    async updatedIncident(data: UpdateIncidentDto, id: string) {
        await this.getIncidentById(id)
        return this.prisma.incident.update({ where: { id }, data })
    }

    async deleteIncident(id: string) {
        await this.getIncidentById(id)
        return this.prisma.incident.delete({ where: { id } })
    }

    async getIncidentById(id: string) {
        const incident = await this.prisma.incident.findUnique({ where: { id } })
        if (!incident) throw new NotFoundException("Incidente não encontrado")
        return incident
    }

    async getAllIncident() {
        return this.prisma.incident.findMany({ orderBy: { createdAt: "desc" } })
    }

    /**
     * Antes vinha de um sorted set no Redis que nunca era limpo (mostrava incidentes já
     * atendidos e só devolvia ids). Uma consulta no Postgres é simples e sempre correta.
     */
    async getPriorityIncidents() {
        return this.prisma.incident.findMany({
            where: { status: "PENDING" },
            orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
            take: 10,
        })
    }
}
