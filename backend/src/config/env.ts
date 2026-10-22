import { z } from "zod"

/**
 * Variáveis de ambiente validadas na inicialização.
 * Se algo obrigatório faltar, a API não sobe e a mensagem diz o que corrigir.
 */
const envSchema = z
    .object({
        NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
        PORT: z.coerce.number().int().positive().default(3000),
        DATABASE_URL: z.string().min(1, "DATABASE_URL é obrigatória"),

        // Gere com: node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"
        JWT_SECRET: z.string().min(32, "JWT_SECRET precisa ter pelo menos 32 caracteres"),
        DEVICE_JWT_SECRET: z.string().min(32, "DEVICE_JWT_SECRET precisa ter pelo menos 32 caracteres"),
        USER_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(60 * 60 * 24),
        DEVICE_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(60 * 60 * 12),

        // Lista separada por vírgula. Vazio = só a mesma origem (as páginas em /public).
        CORS_ORIGINS: z.string().optional(),

        EVENT_BUS_DRIVER: z.enum(["kafka", "memory"]).default("kafka"),
        JOB_QUEUE_DRIVER: z.enum(["rabbitmq", "memory"]).default("rabbitmq"),
        KAFKA_BROKER: z.string().default("localhost:9092"),
        RABBITMQ_URL: z.string().default("amqp://localhost:5672"),

        DISPATCH_ACCEPT_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),
    })
    .refine((e) => e.JWT_SECRET !== e.DEVICE_JWT_SECRET, {
        message: "JWT_SECRET e DEVICE_JWT_SECRET precisam ser diferentes",
        path: ["DEVICE_JWT_SECRET"],
    })

export type Env = z.infer<typeof envSchema>

let cached: Env | undefined

export function env(): Env {
    if (cached) return cached

    const result = envSchema.safeParse(process.env)
    if (!result.success) {
        const problems = result.error.issues
            .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
            .join("\n")
        throw new Error(`Configuração inválida no .env:\n${problems}`)
    }

    cached = result.data
    return cached
}

/** Só para testes: força reler process.env na próxima chamada. */
export function resetEnvCache() {
    cached = undefined
}

export function corsOrigins(): string[] | false {
    const raw = env().CORS_ORIGINS
    if (!raw) return false
    return raw.split(",").map((o) => o.trim()).filter(Boolean)
}
