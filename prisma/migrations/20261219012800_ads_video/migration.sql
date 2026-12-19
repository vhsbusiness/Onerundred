-- CreateTable
CREATE TABLE "AdsVideo" (
    "cardId" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,

    CONSTRAINT "AdsVideo_pkey" PRIMARY KEY ("cardId")
);

-- AddForeignKey
ALTER TABLE "AdsVideo" ADD CONSTRAINT "AdsVideo_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "AgentJob"("cardId") ON DELETE CASCADE ON UPDATE CASCADE;
