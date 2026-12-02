import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common"
import { AssignmentStatus, Prisma, VehiculeStatus } from "@prisma/client"
import { PrismaService } from "../prisma/prisma.service"
import { DispatchDto, DispatchStatusDto } from "./schemas/zod-validation"
import { VehiculesService } from "../vehicules/vehicules.service"
import { OutboxService } from "../messaging/outbox/outbox.service"
import { JOBS, auditEvent, job } from "../messaging/outbox/outbox.messages"
import { env } from "../../config/env"

const ACTIVE_STATUSES: AssignmentStatus[] = ["ASSIGNED", "ACCEPTED", "EN_ROUTE", "ARRIVED"]
const withRelations = { incident: true, vehicule: true } as const

type Tx = Prisma.TransactionClient

type Transition = {
    from: AssignmentStatus
    to: AssignmentStatus
    vehiculeStatus: VehiculeStatus
    stamp?: "acceptedAt" | "arrivedAt" | "completedAt"
    eventType: string
    errorMessage: string
}

/**
 * Regras do despacho. Tudo que muda estado acontece dentro de UMA transação, e as
 * condições ("viatura disponível", "despacho aceito") fazem parte do próprio UPDATE.
 * Assim dois operadores clicando ao mesmo tempo não despacham a mesma viatura duas vezes.
 * Mensagens para Kafka/RabbitMQ vão pelo outbox, gravadas na mesma transação.
 */
@Injectable()
export class DispatchService {
    constructor(
        private prisma: PrismaService,
        private vehiculeService: VehiculesService,
        private outbox: OutboxService,
    ) { }

    async listAssignments() {
        return this.prisma.assignment.findMany({
            include: withRelations,
            orderBy: { assignedAt: "desc" },
        })
    }

    async getAssignmentById(id: string) {
        const assignment = await this.prisma.assignment.findUnique({
            where: { id },
            include: withRelations,
        })
        if (!assignment) throw new NotFoundException("Despacho não encontrado")
        return assignment
    }

    async dispatchIncident(data: DispatchDto) {
        return this.prisma.$transaction(async (tx) => {
            const incident = await tx.incident.updateMany({
                where: { id: data.incidentId, status: "PENDING" },
                data: { status: "IN_PROGRESS" },
            })
            if (incident.count === 0) {
                const exists = await tx.incident.findUnique({ where: { id: data.incidentId }, select: { id: true } })
                if (!exists) throw new NotFoundException("Incidente não encontrado")
                throw new BadRequestException("Incidente não está pendente")
            }

            const vehicule = await tx.vehicule.updateMany({
                where: { id: data.vehiculeId, status: "AVAILABLE" },
                data: { status: "DISPATCHED" },
            })
            if (vehicule.count === 0) {
                const exists = await tx.vehicule.findUnique({ where: { id: data.vehiculeId }, select: { id: true } })
                if (!exists) throw new NotFoundException("Veículo não encontrado")
                throw new BadRequestException("Veículo não está disponível")
            }

            const assignment = await tx.assignment.create({
                data: { incidentId: data.incidentId, vehiculeId: data.vehiculeId },
                include: withRelations,
            })

            const ref = {
                assignmentId: assignment.id,
                incidentId: assignment.incidentId,
                vehiculeId: assignment.vehiculeId,
            }
            await this.outbox.add(tx, [
                auditEvent("DISPATCH_ASSIGNED", ref),
                job(JOBS.DISPATCH_NOTIFY, ref),
                job(JOBS.DISPATCH_ACCEPT_TIMEOUT, { assignmentId: assignment.id }, env().DISPATCH_ACCEPT_TIMEOUT_MS),
            ])

            return assignment
        })
    }

    async autoDispatch(incidentId: string) {
        const candidates = await this.vehiculeService.findNearestVehicule(incidentId)
        if (candidates.length === 0) {
            throw new NotFoundException("Nenhum veículo disponível encontrado")
        }

        // Se o mais próximo for pego por outro operador nesse meio-tempo, tenta o próximo.
        for (const candidate of candidates.slice(0, 3)) {
            try {
                return await this.dispatchIncident({ incidentId, vehiculeId: candidate.id })
            } catch (err) {
                if (err instanceof BadRequestException && err.message === "Veículo não está disponível") continue
                throw err
            }
        }
        throw new NotFoundException("Nenhum veículo disponível encontrado")
    }

    acceptDispatch(data: DispatchStatusDto) {
        // A viatura continua DISPATCHED até a equipe iniciar a rota.
        return this.transition(data.assignmentId, {
            from: "ASSIGNED",
            to: "ACCEPTED",
            vehiculeStatus: "DISPATCHED",
            stamp: "acceptedAt",
            eventType: "DISPATCH_ACCEPTED",
            errorMessage: "Despacho não está pendente",
        })
    }

    startRoute(data: DispatchStatusDto) {
        return this.transition(data.assignmentId, {
            from: "ACCEPTED",
            to: "EN_ROUTE",
            vehiculeStatus: "EN_ROUTE",
            eventType: "EN_ROUTE",
            errorMessage: "Despacho não está aceito",
        })
    }

    arrivedAtScene(data: DispatchStatusDto) {
        return this.transition(data.assignmentId, {
            from: "EN_ROUTE",
            to: "ARRIVED",
            vehiculeStatus: "AT_INCIDENT",
            stamp: "arrivedAt",
            eventType: "ARRIVED_AT_SCENE",
            errorMessage: "Despacho não está em rota",
        })
    }

    completedDispatch(data: DispatchStatusDto) {
        return this.transition(data.assignmentId, {
            from: "ARRIVED",
            to: "COMPLETED",
            vehiculeStatus: "AVAILABLE",
            stamp: "completedAt",
            eventType: "DISPATCH_COMPLETED",
            errorMessage: "Despacho não está no local",
        })
    }

    /** Cancela um despacho ativo: libera a viatura e devolve o incidente para a fila se ficar sem ninguém. */
    async cancelDispatch(data: DispatchStatusDto) {
        return this.prisma.$transaction(async (tx) => {
            const assignment = await this.findOrThrow(tx, data.assignmentId)
            const updated = await tx.assignment.updateMany({
                where: { id: assignment.id, status: { in: ACTIVE_STATUSES } },
                data: { status: "CANCELLED" },
            })
            if (updated.count === 0) throw new BadRequestException("Despacho já foi encerrado")

            await this.releaseAfterCancel(tx, assignment, "DISPATCH_CANCELLED")
            return tx.assignment.findUnique({ where: { id: assignment.id }, include: withRelations })
        })
    }

    /**
     * Chamado pela tarefa agendada no RabbitMQ: se ninguém aceitou no prazo, cancela.
     * Se já foi aceito (ou cancelado), não faz nada — a tarefa pode rodar mais de uma vez sem efeito.
     */
    async expireIfNotAccepted(assignmentId: string): Promise<boolean> {
        return this.prisma.$transaction(async (tx) => {
            const assignment = await tx.assignment.findUnique({ where: { id: assignmentId } })
            if (!assignment) return false

            const updated = await tx.assignment.updateMany({
                where: { id: assignmentId, status: "ASSIGNED" },
                data: { status: "CANCELLED" },
            })
            if (updated.count === 0) return false

            await this.releaseAfterCancel(tx, assignment, "DISPATCH_ACCEPT_TIMEOUT")
            return true
        })
    }

    private async transition(assignmentId: string, t: Transition) {
        return this.prisma.$transaction(async (tx) => {
            const assignment = await this.findOrThrow(tx, assignmentId)

            const updated = await tx.assignment.updateMany({
                where: { id: assignmentId, status: t.from },
                data: { status: t.to, ...(t.stamp ? { [t.stamp]: new Date() } : {}) },
            })
            if (updated.count === 0) throw new BadRequestException(t.errorMessage)

            // A viatura vem do despacho salvo, nunca do corpo da requisição.
            await tx.vehicule.update({
                where: { id: assignment.vehiculeId },
                data: { status: t.vehiculeStatus },
            })

            if (t.to === "COMPLETED") {
                const stillActive = await this.countActive(tx, assignment.incidentId)
                if (stillActive === 0) {
                    await tx.incident.update({
                        where: { id: assignment.incidentId },
                        data: { status: "RESOLVED" },
                    })
                }
            }

            await this.outbox.add(tx, [auditEvent(t.eventType, {
                assignmentId,
                incidentId: assignment.incidentId,
                vehiculeId: assignment.vehiculeId,
            })])

            return tx.assignment.findUnique({ where: { id: assignmentId }, include: withRelations })
        })
    }

    private async releaseAfterCancel(
        tx: Tx,
        assignment: { id: string; incidentId: string; vehiculeId: string },
        eventType: string,
    ) {
        await tx.vehicule.update({
            where: { id: assignment.vehiculeId },
            data: { status: "AVAILABLE" },
        })

        const stillActive = await this.countActive(tx, assignment.incidentId)
        if (stillActive === 0) {
            await tx.incident.updateMany({
                where: { id: assignment.incidentId, status: "IN_PROGRESS" },
                data: { status: "PENDING" },
            })
        }

        await this.outbox.add(tx, [auditEvent(eventType, {
            assignmentId: assignment.id,
            incidentId: assignment.incidentId,
            vehiculeId: assignment.vehiculeId,
        })])
    }

    private async findOrThrow(tx: Tx, assignmentId: string) {
        const assignment = await tx.assignment.findUnique({ where: { id: assignmentId } })
        if (!assignment) throw new NotFoundException("Despacho não encontrado")
        return assignment
    }

    private countActive(tx: Tx, incidentId: string) {
        return tx.assignment.count({
            where: { incidentId, status: { in: ACTIVE_STATUSES } },
        })
    }
}
