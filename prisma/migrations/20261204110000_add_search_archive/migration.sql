-- CreateTable
CREATE TABLE "SearchArchive" (
    "id" VARCHAR(32) NOT NULL,
    "keyword" VARCHAR(64) NOT NULL,
    "urlHash" VARCHAR(40) NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "image" TEXT NOT NULL DEFAULT '',
    "shareKey" VARCHAR(160) NOT NULL DEFAULT '',
    "source" VARCHAR(80) NOT NULL DEFAULT '',
    "panType" VARCHAR(20) NOT NULL DEFAULT 'other',
    "hitCount" INTEGER NOT NULL DEFAULT 0,
    "invalidNum" SMALLINT NOT NULL DEFAULT 0,
    "status" SMALLINT NOT NULL DEFAULT 1,
    "lastSeenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3),

    CONSTRAINT "SearchArchive_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SearchArchive_keyword_urlHash_key" ON "SearchArchive"("keyword", "urlHash");

-- CreateIndex
CREATE INDEX "SearchArchive_keyword_status_lastSeenAt_idx" ON "SearchArchive"("keyword", "status", "lastSeenAt");

-- CreateIndex
CREATE INDEX "SearchArchive_lastSeenAt_idx" ON "SearchArchive"("lastSeenAt");
