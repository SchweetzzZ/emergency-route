import { Injectable } from "@nestjs/common"
import { JwtService } from "@nestjs/jwt"
import { env } from "../../config/env"

export const USER_AUDIENCE = "user"
export const DEVICE_AUDIENCE = "tracking-device"

export type UserTokenPayload = { sub: string; email: string; role: string }
export type DeviceTokenPayload = { sub: string; type: "tracking-device"; vehiculeId: string }

/**
 * Tokens de usuário e de dispositivo são assinados com segredos E audiences diferentes.
 * Assim um token de GPS nunca é aceito como login de usuário, e vice-versa.
 */
@Injectable()
export class TokenService {
    constructor(private readonly jwt: JwtService) { }

    signUser(payload: UserTokenPayload): string {
        return this.jwt.sign(payload, {
            secret: env().JWT_SECRET,
            audience: USER_AUDIENCE,
            expiresIn: env().USER_TOKEN_TTL_SECONDS,
        })
    }

    verifyUser(token: string): UserTokenPayload {
        return this.jwt.verify<UserTokenPayload>(token, {
            secret: env().JWT_SECRET,
            audience: USER_AUDIENCE,
        })
    }

    signDevice(vehiculeId: string): { token: string; expiresInSeconds: number } {
        const expiresInSeconds = env().DEVICE_TOKEN_TTL_SECONDS
        const payload: DeviceTokenPayload = { sub: vehiculeId, type: "tracking-device", vehiculeId }
        const token = this.jwt.sign(payload, {
            secret: env().DEVICE_JWT_SECRET,
            audience: DEVICE_AUDIENCE,
            expiresIn: expiresInSeconds,
        })
        return { token, expiresInSeconds }
    }

    verifyDevice(token: string): DeviceTokenPayload {
        const payload = this.jwt.verify<DeviceTokenPayload>(token, {
            secret: env().DEVICE_JWT_SECRET,
            audience: DEVICE_AUDIENCE,
        })
        if (payload.type !== "tracking-device" || typeof payload.vehiculeId !== "string") {
            throw new Error("Token de dispositivo inválido")
        }
        return payload
    }
}
