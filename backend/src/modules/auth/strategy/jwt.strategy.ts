import { ExtractJwt, Strategy } from "passport-jwt"
import { PassportStrategy } from "@nestjs/passport"
import { Injectable, UnauthorizedException } from "@nestjs/common"
import { Request } from "express"
import { env } from "../../../config/env"
import { USER_AUDIENCE, UserTokenPayload } from "../token.service"
import { permissionsForRole } from "../../common/enums/permissions.enum"

const cookieExtractor = (req: Request) => req?.cookies?.access_token ?? null

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
    constructor() {
        super({
            jwtFromRequest: ExtractJwt.fromExtractors([
                cookieExtractor,
                ExtractJwt.fromAuthHeaderAsBearerToken(),
            ]),
            ignoreExpiration: false,
            secretOrKey: env().JWT_SECRET,
            // Tokens de dispositivo têm outro segredo e outra audience: são recusados aqui.
            audience: USER_AUDIENCE,
        })
    }

    validate(payload: UserTokenPayload & { type?: string }) {
        if (payload.type === "tracking-device" || !payload.sub) {
            throw new UnauthorizedException("Token não é de usuário")
        }
        return {
            id: payload.sub,
            email: payload.email,
            role: payload.role,
            permissions: permissionsForRole(payload.role),
        }
    }
}
