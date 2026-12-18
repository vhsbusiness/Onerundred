-- CreateTable
CREATE TABLE "AgentJob" (
    "cardId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "message" TEXT NOT NULL DEFAULT '',
    "url" TEXT,
    "options" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentJob_pkey" PRIMARY KEY ("cardId")
);

-- CreateTable
CREATE TABLE "AgentStep" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "boardId" TEXT NOT NULL,
    "listId" TEXT NOT NULL,
    "cardId" TEXT,
    "done" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "AgentStep_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentEvent" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AgentJob_status_updatedAt_idx" ON "AgentJob"("status", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "AgentStep_cardId_key" ON "AgentStep"("cardId");

-- CreateIndex
CREATE UNIQUE INDEX "AgentStep_jobId_position_key" ON "AgentStep"("jobId", "position");

-- CreateIndex
CREATE INDEX "AgentEvent_jobId_createdAt_idx" ON "AgentEvent"("jobId", "createdAt");

-- AddForeignKey
ALTER TABLE "AgentJob" ADD CONSTRAINT "AgentJob_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "Card"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentStep" ADD CONSTRAINT "AgentStep_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "AgentJob"("cardId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentEvent" ADD CONSTRAINT "AgentEvent_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "AgentJob"("cardId") ON DELETE CASCADE ON UPDATE CASCADE;
