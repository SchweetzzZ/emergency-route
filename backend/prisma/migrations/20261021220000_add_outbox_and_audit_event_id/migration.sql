-- CreateEnum
CREATE TYPE "OutboxKind" AS ENUM ('EVENT', 'JOB');

-- AlterTable
ALTER TABLE "Auditlog" ADD COLUMN     "eventId" TEXT;

-- CreateTable
CREATE TABLE "OutboxMessage" (
    "id" TEXT NOT NULL,
    "kind" "OutboxKind" NOT NULL,
    "destination" TEXT NOT NULL,
    "key" TEXT,
    "payload" JSONB NOT NULL,
    "delayMs" INTEGER,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OutboxMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OutboxMessage_publishedAt_availableAt_idx" ON "OutboxMessage"("publishedAt", "availableAt");

-- CreateIndex
CREATE UNIQUE INDEX "Auditlog_eventId_key" ON "Auditlog"("eventId");

