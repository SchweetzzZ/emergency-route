import { z } from "zod"

export const DispatchSchema = z.object({
    incidentId: z.string().uuid(),
    vehiculeId: z.string().uuid()
})

export type DispatchDto = z.infer<typeof DispatchSchema>

export const AutoDispatchSchema = z.object({
    incidentId: z.string().uuid(),
})

export type AutoDispatchDto = z.infer<typeof AutoDispatchSchema>

// Só o id do despacho: viatura e incidente vêm do próprio Assignment no banco.
// Campos extras que o front ainda envia (vehiculeId, incidentId, status) são ignorados.
export const DispatchStatusSchema = z.object({
    assignmentId: z.string().uuid(),
})

export type DispatchStatusDto = z.infer<typeof DispatchStatusSchema>
