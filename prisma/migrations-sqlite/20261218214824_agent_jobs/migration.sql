-- CreateTable
CREATE TABLE "AgentJob" (
    "cardId" TEXT NOT NULL PRIMARY KEY,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "message" TEXT NOT NULL DEFAULT '',
    "url" TEXT,
    "options" TEXT NOT NULL DEFAULT '',
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AgentJob_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "Card" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AgentStep" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "jobId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "boardId" TEXT NOT NULL,
    "listId" TEXT NOT NULL,
    "cardId" TEXT,
    "done" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "AgentStep_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "AgentJob" ("cardId") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AgentEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "jobId" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AgentEvent_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "AgentJob" ("cardId") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "AgentJob_status_updatedAt_idx" ON "AgentJob"("status", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "AgentStep_cardId_key" ON "AgentStep"("cardId");

-- CreateIndex
CREATE UNIQUE INDEX "AgentStep_jobId_position_key" ON "AgentStep"("jobId", "position");

-- CreateIndex
CREATE INDEX "AgentEvent_jobId_createdAt_idx" ON "AgentEvent"("jobId", "createdAt");
