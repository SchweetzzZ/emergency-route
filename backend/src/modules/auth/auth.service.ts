import { ConflictException, Injectable, UnauthorizedException } from "@nestjs/common"
import type { RegisterDto, LoginDto } from "./schemas/auth-zod"
import { PrismaService } from "../prisma/prisma.service"
import bcrypt from "bcrypt"
import { TokenService } from "./token.service"
import { permissionsForRole } from "../common/enums/permissions.enum"

const publicUserFields = {
    id: true,
    name: true,
    email: true,
    phone: true,
    role: true,
    createdAt: true,
} as const

@Injectable()
export class AuthService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly tokens: TokenService,
    ) { }

    async validateUser(data: LoginDto) {
        const user = await this.prisma.user.findUnique({
            where: { email: data.email }
        })

        // Mesma mensagem para e-mail inexistente e senha errada: não revela quem tem conta.
        const valid = user ? await bcrypt.compare(data.password, user.password) : false
        if (!user || !valid) throw new UnauthorizedException("E-mail ou senha inválidos")

        return user
    }

    async register(data: RegisterDto) {
        const exists = await this.prisma.user.findUnique({ where: { email: data.email }, select: { id: true } })
        if (exists) throw new ConflictException("E-mail já cadastrado")

        const hashPass = await bcrypt.hash(data.password, 10)

        // O select garante que o hash da senha nunca sai na resposta.
        return this.prisma.user.create({
            data: {
                ...data,
                password: hashPass
            },
            select: publicUserFields,
        })
    }

    async signIn(data: LoginDto) {
        const user = await this.validateUser(data)

        return {
            access_token: this.tokens.signUser({ sub: user.id, email: user.email, role: user.role }),
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                role: user.role,
                permissions: permissionsForRole(user.role),
            },
        }
    }
}
