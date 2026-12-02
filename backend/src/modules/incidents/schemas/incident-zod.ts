import { z } from 'zod';

// status não é aceito na criação: todo incidente nasce PENDING.
// (O front ainda envia status: 'PENDING'; o Zod descarta campos desconhecidos.)
export const createIncidentSchema = z.object({
    type: z.enum(['ACCIDENT', 'FIRE', 'MEDICAL']),
    location: z.string().trim().min(1),
    description: z.string().trim().min(1),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    priority: z.number().int().min(0).max(100).optional(),
});

export const updateIncidentSchema = createIncidentSchema.partial().extend({
    status: z.enum(['PENDING', 'IN_PROGRESS', 'RESOLVED']).optional(),
});

export type CreateIncidentDto = z.infer<typeof createIncidentSchema>;
export type UpdateIncidentDto = z.infer<typeof updateIncidentSchema>;
