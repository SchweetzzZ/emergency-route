import { Injectable, Logger } from "@nestjs/common"
import { BusMessage, EventBus, EventHandler, Topic } from "../messaging.types"

/**
 * Implementação em memória, só para desenvolvimento e testes (EVENT_BUS_DRIVER=memory).
 * Não persiste nada: se a API reiniciar, eventos em andamento se perdem.
 */
@Injectable()
export class InMemoryEventBus implements EventBus {
    private readonly logger = new Logger(InMemoryEventBus.name)
    private readonly subscribers = new Map<Topic, Map<string, EventHandler<any>>>()

    async publish<T>(topic: Topic, message: BusMessage<T>): Promise<void> {
        const groups = this.subscribers.get(topic)
        if (!groups) return
        // Entrega assíncrona, como num broker: quem publica não espera o consumidor.
        for (const handler of groups.values()) {
            setImmediate(() => {
                handler(message.payload, { id: message.id, topic }).catch((err) =>
                    this.logger.error(`Falha no consumidor de ${topic}: ${err?.message ?? err}`),
                )
            })
        }
    }

    async subscribe<T>(topic: Topic, groupId: string, handler: EventHandler<T>): Promise<void> {
        if (!this.subscribers.has(topic)) this.subscribers.set(topic, new Map())
        this.subscribers.get(topic)!.set(groupId, handler as EventHandler<any>)
    }
}
