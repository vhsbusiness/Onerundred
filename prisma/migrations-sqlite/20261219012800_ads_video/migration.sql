-- CreateTable
CREATE TABLE "AdsVideo" (
    "cardId" TEXT NOT NULL PRIMARY KEY,
    "bytes" BLOB NOT NULL,
    CONSTRAINT "AdsVideo_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "AgentJob" ("cardId") ON DELETE CASCADE ON UPDATE CASCADE
);
