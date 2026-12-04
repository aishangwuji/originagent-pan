-- CreateTable
CREATE TABLE "SearchCallLog" (
    "id" VARCHAR(32) NOT NULL,
    "apiId" VARCHAR(32) NOT NULL DEFAULT '',
    "name" VARCHAR(80) NOT NULL,
    "type" VARCHAR(20) NOT NULL,
    "success" BOOLEAN NOT NULL,
    "resultCount" SMALLINT NOT NULL DEFAULT 0,
    "durationMs" INTEGER NOT NULL DEFAULT 0,
    "error" VARCHAR(200) NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SearchCallLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SearchCallLog_createdAt_idx" ON "SearchCallLog"("createdAt");

-- CreateIndex
CREATE INDEX "SearchCallLog_apiId_createdAt_idx" ON "SearchCallLog"("apiId", "createdAt");
