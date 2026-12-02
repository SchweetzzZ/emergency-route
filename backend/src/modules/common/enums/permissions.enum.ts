import { Role } from "./roles.enum"

export const PERMISSIONS = {
    incident: {
        create: "incident:create",
        update: "incident:update",
        delete: "incident:delete",
        read: "incident:read",
    },
    vehicule: {
        create: "vehicule:create",
        update: "vehicule:update",
        delete: "vehicule:delete",
        read: "vehicule:read",
    },
    tracking: {
        // Ver localização ao vivo e histórico de GPS.
        read: "tracking:read",
        // Emitir token de dispositivo e enviar posições pelo navegador.
        manageDevices: "tracking:devices",
    },
} as const

export type Permission = {
    [K in keyof typeof PERMISSIONS]: typeof PERMISSIONS[K][keyof typeof PERMISSIONS[K]]
}[keyof typeof PERMISSIONS]

const ALL_PERMISSIONS = Object.values(PERMISSIONS).flatMap(
    (category) => Object.values(category),
) as Permission[]

/**
 * Fonte única das permissões por papel. Calculada a cada requisição a partir do papel,
 * então mudar o papel de alguém vale na hora, sem esperar o token expirar.
 * Localização não entra no papel USER: é dado pessoal (LGPD).
 */
export function permissionsForRole(role: Role | string | undefined): Permission[] {
    if (role === Role.ADMIN) return ALL_PERMISSIONS
    return [PERMISSIONS.incident.read, PERMISSIONS.vehicule.read]
}

export function hasPermission(
    user: { role?: string; permissions?: readonly string[] } | undefined,
    permission: Permission,
): boolean {
    if (!user) return false
    if (user.role === Role.ADMIN) return true
    return (user.permissions ?? permissionsForRole(user.role)).includes(permission)
}
