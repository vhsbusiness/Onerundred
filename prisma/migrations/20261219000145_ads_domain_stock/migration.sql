-- CreateTable
CREATE TABLE "AdsDomain" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "zone" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "orderId" TEXT,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdsDomain_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AdsDomain_zone_key" ON "AdsDomain"("zone");

-- CreateIndex
CREATE UNIQUE INDEX "AdsDomain_host_key" ON "AdsDomain"("host");

-- CreateIndex
CREATE UNIQUE INDEX "AdsDomain_orderId_key" ON "AdsDomain"("orderId");

-- CreateIndex
CREATE INDEX "AdsDomain_userId_enabled_orderId_createdAt_id_idx" ON "AdsDomain"("userId", "enabled", "orderId", "createdAt", "id");

-- AddForeignKey
ALTER TABLE "AdsDomain" ADD CONSTRAINT "AdsDomain_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
