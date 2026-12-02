# 🚨 Emergency Route

[![CI](https://github.com/SchweetzzZ/emergency-route/actions/workflows/git-action-on.yaml/badge.svg)](https://github.com/SchweetzzZ/emergency-route/actions/workflows/git-action-on.yaml)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![NestJS](https://img.shields.io/badge/NestJS-E0234E?logo=nestjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-2D3748?logo=prisma&logoColor=white)
![Kafka](https://img.shields.io/badge/Apache%20Kafka-231F20?logo=apachekafka&logoColor=white)
![RabbitMQ](https://img.shields.io/badge/RabbitMQ-FF6600?logo=rabbitmq&logoColor=white)
![Socket.IO](https://img.shields.io/badge/Socket.IO-010101?logo=socketdotio&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-2496ED?logo=docker&logoColor=white)

API de **despacho de emergências e rastreamento de viaturas em tempo real**. Um operador registra um incidente (acidente, incêndio, atendimento médico), o sistema encontra a viatura disponível mais próxima, despacha e acompanha todo o ciclo do atendimento, enquanto as viaturas enviam GPS ao vivo para o painel.

O projeto nasceu para estudar **WebSocket, Kafka e RabbitMQ** num cenário real, e foi evoluindo com foco no que costuma quebrar em sistemas distribuídos: concorrência, mensagens duplicadas, broker fora do ar e segurança de dados de localização.

---

## ✨ Destaques técnicos

| Problema | Como foi resolvido |
| --- | --- |
| Dois operadores despachando a mesma viatura ao mesmo tempo | Toda mudança de estado roda em **uma transação** e a condição (`status = AVAILABLE`) faz parte do próprio `UPDATE`. Se outro operador pegou a viatura antes, o auto-despacho tenta a próxima mais próxima. |
| Banco salva, mas o broker cai (ou o contrário) | **Transactional Outbox**: as mensagens são gravadas na mesma transação do negócio e um relay publica no Kafka/RabbitMQ, com `FOR UPDATE SKIP LOCKED` e backoff. Nada é enviado para uma mudança que sofreu rollback. |
| Mensagem entregue duas vezes (at-least-once) | Consumidores **idempotentes**: `Telemetry.clientEventId` e `Auditlog.eventId` são únicos, então duplicatas são ignoradas. |
| Rastreador perde conexão no meio do caminho | O cliente guarda as posições não confirmadas numa fila local e reenvia. A API só confirma (`location.accepted`) depois que o Kafka aceitou com `acks: -1`. |
| Ninguém aceita o despacho | Job atrasado no RabbitMQ cancela o despacho após `DISPATCH_ACCEPT_TIMEOUT_MS`, libera a viatura e devolve o incidente à fila. |
| Mensagem inválida travando o consumidor | **Dead-letter queues**: `<topic>.dlq` no Kafka e `X.delay` / `X.dlq` no RabbitMQ, com 3 tentativas antes do dead-letter. |
| Acoplamento com a infraestrutura | Os serviços dependem de duas interfaces (`EventBus` e `JobQueue`). Com `memory` nos drivers a API roda **sem Kafka nem RabbitMQ**, e trocar por Redis Streams/BullMQ é só escrever um novo adapter. |
| Localização é dado pessoal (LGPD) | Rotas de rastreamento exigem a permissão `tracking:read`. Tokens de dispositivo e de usuário usam **segredos e audiences diferentes**, expiram e só publicam posições da própria viatura. |

---

## 🏗️ Arquitetura

```mermaid
flowchart LR
    subgraph Clientes
        T[📍 Rastreador da viatura]
        D[🖥️ Painel do operador]
    end

    subgraph API["API NestJS"]
        WS[Gateway Socket.IO]
        REST[REST + Swagger]
        DS[Dispatch Service]
        OB[(Outbox)]
        RL[Outbox Relay]
    end

    PG[(PostgreSQL)]
    K[[Kafka]]
    R[[RabbitMQ]]
    TW[Consumer<br/>telemetry-writer]

    T -->|"location.update"| WS
    WS -->|"acks: -1"| K
    K --> TW --> PG
    TW -.->|"vehicule.location.updated"| D

    D -->|"HTTP"| REST --> DS
    DS -->|"mesma transação"| PG
    DS --> OB
    OB --> RL
    RL -->|"eventos / auditoria"| K
    RL -->|"jobs / timeout"| R
    R --> DS
```

### Ciclo de vida de um despacho

```mermaid
stateDiagram-v2
    [*] --> ASSIGNED: auto-despacho (viatura mais próxima)
    ASSIGNED --> ACCEPTED: equipe aceita
    ASSIGNED --> CANCELLED: timeout sem aceite ou cancelamento
    ACCEPTED --> EN_ROUTE: inicia rota
    EN_ROUTE --> ARRIVED: chega ao local
    ARRIVED --> COMPLETED: finaliza
    ACCEPTED --> CANCELLED: cancelamento manual
    EN_ROUTE --> CANCELLED: cancelamento manual
    ARRIVED --> CANCELLED: cancelamento manual
    COMPLETED --> [*]
    CANCELLED --> [*]
```

---

## 🧰 Stack

- **Back-end:** Node.js 20, TypeScript, NestJS 11
- **Banco:** PostgreSQL 15 + Prisma ORM 7 (migrations versionadas)
- **Mensageria:** Kafka (KRaft, sem Zookeeper) para eventos e RabbitMQ para jobs com retry e atraso
- **Tempo real:** Socket.IO
- **Segurança:** JWT (Passport), bcrypt, RBAC com permissões, validação com Zod, CORS restrito
- **Docs:** Swagger / OpenAPI em `/api/docs`
- **Infra:** Docker multi-stage, Docker Compose, GitHub Actions (build + testes a cada push)
- **Front de testes:** páginas HTML + Tailwind servidas pela própria API (login, dashboard, incidentes, viaturas, despachos, rastreamento)

---

## 🚀 Como rodar

### Pré-requisitos

- Docker e Docker Compose
- Node.js 20+ (só para rodar fora do Docker)

### Com Docker (stack completa)

```bash
git clone https://github.com/SchweetzzZ/emergency-route.git
cd emergency-route/backend

cp .env.example .env
# Preencha JWT_SECRET e DEVICE_JWT_SECRET (dois valores diferentes, 32+ caracteres):
node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"

docker compose up --build
```

As migrations rodam automaticamente quando a API sobe.

| Serviço | URL |
| --- | --- |
| Painel (front de testes) | http://localhost:3000 |
| Swagger | http://localhost:3000/api/docs |
| Health check | http://localhost:3000/health |
| RabbitMQ Management | http://localhost:15672 |

### Sem Kafka e RabbitMQ (modo leve)

No `.env`, use os adapters em memória e suba só o Postgres:

```env
EVENT_BUS_DRIVER=memory
JOB_QUEUE_DRIVER=memory
```

```bash
docker compose up -d postgres
npm install
npx prisma generate
npx prisma migrate deploy
npm run start:dev
```

---

## 📡 API

A documentação completa e interativa fica no **Swagger** (`/api/docs`). Resumo dos recursos:

| Recurso | Rotas principais |
| --- | --- |
| `auth` | `POST /auth/register`, `POST /auth/login` |
| `incidents` | CRUD + `GET /incidents/priority` |
| `vehicules` | CRUD + `GET /vehicules/online`, `GET /vehicules/nearest/:incidentId` |
| `dispatch` | `POST /dispatch/auto`, `/accept`, `/start-route`, `/arrived`, `/complete`, `/cancel` |
| `tracking` | `POST /tracking/device-token/:vehiculeId`, `GET current`, `history`, `telemetry`, `stats` |
| `health` | `GET /health` |

### Eventos WebSocket

| Evento | Direção | Função |
| --- | --- | --- |
| `location.update` | rastreador → API | Envia uma posição GPS validada |
| `location.accepted` | API → rastreador | Confirma que o Kafka aceitou o evento |
| `vehicule.location.updated` | API → painel | Posição processada, em tempo real |
| `vehicule_join` / `vehicule_leave` | painel → API | Entra/sai da sala de uma viatura |
| `dispatch_assigned` | API → painel | Notifica um novo despacho |

Mais detalhes (payloads, garantias de entrega, autenticação de dispositivos) no [README do backend](backend/README.md).

---

## 🧪 Testes e qualidade

```bash
cd backend
npm test          # testes unitários (Jest)
npm run test:e2e  # testes end-to-end
npm run lint
```

Os testes cobrem as regras críticas: transições e concorrência do despacho, guard de permissões, emissão e validação de tokens, gateway de tempo real e adapters de mensageria. O pipeline do GitHub Actions compila e roda os testes a cada push na `main`.

---

## 📁 Estrutura

```text
backend/
├── prisma/              # schema e migrations
├── public/              # front de testes (HTML + Tailwind)
├── src/
│   ├── config/          # validação do .env na subida
│   └── modules/
│       ├── auth/        # registro, login, JWT de usuário e de dispositivo
│       ├── common/      # guards, decorators, RBAC, pipe Zod
│       ├── incidents/
│       ├── vehicules/   # inclui busca da viatura mais próxima (Haversine)
│       ├── dispatch/    # regras e máquina de estados do despacho
│       ├── tracking/    # ingestão de telemetria e consultas
│       ├── realtime/    # gateway Socket.IO
│       ├── messaging/   # EventBus, JobQueue, adapters e outbox
│       ├── audit/       # trilha de auditoria via Kafka
│       └── health/
├── test/                # e2e
├── docker-compose.yml
└── dockerfile
```

---

## 🗺️ Próximos passos

- [ ] Front-end em React substituindo as páginas de teste
- [ ] App/rastreador mobile para a equipe da viatura
- [ ] Busca geoespacial com PostGIS no lugar do cálculo em memória
- [ ] Adapter Redis Streams / BullMQ para ambientes menores
- [ ] Deploy real no pipeline de CD (hoje é simulado)
- [ ] Observabilidade: logs estruturados com correlação e métricas

---

## 👤 Autor

**Jônatas Caçula Soares**, desenvolvedor full stack TypeScript

[GitHub](https://github.com/SchweetzzZ)
