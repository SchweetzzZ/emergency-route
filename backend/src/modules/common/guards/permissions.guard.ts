import { Injectable, CanActivate, ExecutionContext, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { Permission, hasPermission } from "../enums/permissions.enum";
import { PERMISSION_KEY } from "../decorators/permission.decorator";

@Injectable()
export class PermissionGuard implements CanActivate {
    constructor(private reflector: Reflector) { }

    canActivate(context: ExecutionContext) {
        const requiredPermissions = this.reflector.getAllAndOverride<Permission[]>(
            PERMISSION_KEY,
            [context.getHandler(), context.getClass()]
        )
        const { user } = context.switchToHttp().getRequest()

        if (!user) throw new UnauthorizedException("Usuário não autenticado")

        // TODO (Fase 1): negar por padrão quando a rota não declarar permissão.
        // Mantido liberado por enquanto nas rotas de incidentes/viaturas para facilitar os testes.
        if (!requiredPermissions || requiredPermissions.length === 0) return true

        return requiredPermissions.every((permission) => hasPermission(user, permission))
    }
}
