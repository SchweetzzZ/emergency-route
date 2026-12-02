# EmergenceRoute

NestJS API for emergency dispatch and real-time vehicle tracking. The system uses PostgreSQL, Kafka, RabbitMQ, Redis, Prisma, and Socket.IO.

## Modules

- **Dispatch:** creates incidents, assigns the nearest available vehicle, and tracks the assignment lifecycle: `ASSIGNED → ACCEPTED → EN_ROUTE → ARRIVED → COMPLETED` (or `CANCELLED`, manually or when nobody accepts within `DISPATCH_ACCEPT_TIMEOUT_MS`).
- **Messaging:** `EventBus` (Kafka) and `JobQueue` (RabbitMQ) interfaces plus a transactional outbox. See [Messaging](#messaging).
- **Tracking:** receives live GPS telemetry through WebSocket, records history, and updates operators in real time.
- **Realtime:** authenticates Socket.IO clients and publishes dispatch and location events to subscribed vehicle rooms.

## Tracking architecture

Telemetry is WebSocket-first. HTTP remains available for authenticated read operations, history, statistics, and issuing device tokens; it is not used to publish live GPS positions.

```text
Tracker
  → WebSocket: location.update
  → validates device token and payload
  → EventBus (Kafka): location-updates
  → consumer group "telemetry-writer" writes Telemetry and updates Vehicule
  → WebSocket: vehicule.location.updated
  → Operator dashboard
```

The tracker stores unconfirmed positions in a local queue. Each event has a stable `eventId`; after reconnection, the same event can be resent safely without duplicating telemetry.

### Socket.IO events

| Event | Direction | Purpose |
| --- | --- | --- |
| `location.update` | tracker → API | Sends a validated GPS position. |
| `location.accepted` | API → tracker | Confirms Kafka accepted the event. |
| `vehicule.location.updated` | API → dashboard | Sends a processed live position to subscribed operators. |
| `vehicule_join` / `vehicule_leave` | dashboard → API | Joins or leaves a vehicle room. |
| `dispatch_assigned` | API → dashboard | Notifies a dispatched vehicle. |
| `location.simulate` | admin dashboard → API | Development-only route simulation. |

### Location payload

```json
{
  "eventId": "uuid",
  "sequence": 42,
  "vehiculeId": "uuid",
  "latitude": -23.561684,
  "longitude": -46.655981,
  "speed": 11.1,
  "accuracy": 5,
  "heading": 90,
  "capturedAt": "2026-07-13T12:00:00.000Z"
}
```

`eventId` is unique and makes Kafka retries idempotent. `capturedAt` records when GPS captured the position, rather than when the server received it.

## Messaging

Services never call Kafka or RabbitMQ directly. They depend on two small interfaces in `src/modules/messaging/messaging.types.ts`:

| Interface | Used for | Default adapter | Dev/test adapter |
| --- | --- | --- | --- |
| `EventBus` | Facts that happened, read by many consumers (telemetry, audit) | `KafkaEventBus` | `InMemoryEventBus` |
| `JobQueue` | Work done once, with retry and optional delay (dispatch notification, accept timeout) | `RabbitJobQueue` | `InMemoryJobQueue` |

The adapter is chosen by `EVENT_BUS_DRIVER` / `JOB_QUEUE_DRIVER`. Setting both to `memory` runs the API without Kafka or RabbitMQ. A Redis Streams / BullMQ adapter can be added later without touching the services.

### Outbox

Business code writes messages to the `OutboxMessage` table **in the same database transaction** as the change (`OutboxService.add(tx, [...])`). `OutboxRelay` publishes them every second, leasing rows with `FOR UPDATE SKIP LOCKED` and retrying with backoff. A broker outage no longer blocks dispatches, and no message is sent for a change that was rolled back. Delivery is at-least-once: `Auditlog.eventId` and `Telemetry.clientEventId` are unique so duplicates are ignored.

### Failure handling

- Kafka: invalid or failing messages go to `<topic>.dlq` instead of stopping the consumer.
- RabbitMQ: each job `X` has `X`, `X.delay` (TTL then back to `X`) and `X.dlq`. Failed jobs are retried 3 times, then dead-lettered. The connection reconnects automatically.

## Kafka delivery guarantee

Location events are sent with `acks: -1`:

```ts
await producer.send({
  topic: "location-updates",
  acks: -1,
  messages: [{ key: vehiculeId, value: JSON.stringify(location) }],
});
```

The API emits `location.accepted` only after `producer.send()` resolves. If Kafka rejects the message, the tracker keeps it in its local queue. This confirms Kafka accepted the event; PostgreSQL persistence happens asynchronously in the consumer.

The compose environment uses one Kafka broker, so `acks: -1` confirms the single broker only. Production replication requires multiple brokers and an appropriate `min.insync.replicas` configuration.

## Authentication

An admin issues a temporary device token for a vehicle:

```text
POST /tracking/device-token/:vehiculeId
Authorization: Bearer <admin-user-token>
```

User and device tokens are signed with **different secrets and audiences** (`JWT_SECRET` / `DEVICE_JWT_SECRET`), so a device token is never accepted as a user login and vice versa. The device token expires after `DEVICE_TOKEN_TTL_SECONDS` (12 hours by default) and can only publish positions for its associated vehicle.

Location is personal data: every `/tracking/*` route and the `vehicule_join` socket event require the `tracking:read` permission (ADMIN only for now). Permissions are derived from the role on every request (`permissionsForRole`).

## Tracking read endpoints

- `GET /tracking/current/:vehiculeId`
- `GET /tracking/history/:vehiculeId`
- `GET /tracking/telemetry/:vehiculeId?hours=2`
- `GET /tracking/stats/:vehiculeId`

## Setup

```bash
cd backend
cp .env.example .env   # fill JWT_SECRET and DEVICE_JWT_SECRET
npm install
npm exec prisma generate
npm exec prisma migrate deploy
npm run start:dev
```

For the full local stack:

```bash
docker compose up --build
```

## Verification

```bash
npm exec prisma validate
npm run build
npm test
```
