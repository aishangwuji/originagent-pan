-- CreateTable
CREATE TABLE "ApiTenant" (
    "id" VARCHAR(32) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "contact" VARCHAR(200) NOT NULL DEFAULT '',
    "status" SMALLINT NOT NULL DEFAULT 1,
    "note" VARCHAR(500) NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3),

    CONSTRAINT "ApiTenant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApiTenantKey" (
    "id" VARCHAR(32) NOT NULL,
    "tenantId" VARCHAR(32) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "keyPrefix" VARCHAR(24) NOT NULL,
    "keyHash" VARCHAR(64) NOT NULL,
    "keySalt" VARCHAR(32) NOT NULL,
    "scopes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "dailyQuota" INTEGER NOT NULL DEFAULT 2000,
    "rateLimit" SMALLINT NOT NULL DEFAULT 120,
    "expiresAt" TIMESTAMPTZ(3),
    "revokedAt" TIMESTAMPTZ(3),
    "lastUsedAt" TIMESTAMPTZ(3),
    "createdBy" VARCHAR(50) NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3),

    CONSTRAINT "ApiTenantKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApiRequestLog" (
    "id" VARCHAR(32) NOT NULL,
    "keyId" VARCHAR(32) NOT NULL DEFAULT '',
    "tenantId" VARCHAR(32) NOT NULL DEFAULT '',
    "action" VARCHAR(40) NOT NULL DEFAULT '',
    "method" VARCHAR(10) NOT NULL,
    "path" VARCHAR(200) NOT NULL,
    "statusCode" INTEGER NOT NULL DEFAULT 200,
    "durationMs" INTEGER NOT NULL DEFAULT 0,
    "resultCount" INTEGER NOT NULL DEFAULT 0,
    "ipHash" VARCHAR(32) NOT NULL DEFAULT '',
    "error" VARCHAR(300) NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApiRequestLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ApiTenant_status_idx" ON "ApiTenant"("status");
CREATE INDEX "ApiTenant_createdAt_idx" ON "ApiTenant"("createdAt");
CREATE INDEX "ApiTenantKey_tenantId_idx" ON "ApiTenantKey"("tenantId");
CREATE INDEX "ApiTenantKey_tenantId_revokedAt_idx" ON "ApiTenantKey"("tenantId", "revokedAt");
CREATE INDEX "ApiTenantKey_createdAt_idx" ON "ApiTenantKey"("createdAt");
CREATE UNIQUE INDEX "ApiTenantKey_keyPrefix_key" ON "ApiTenantKey"("keyPrefix");
CREATE INDEX "ApiRequestLog_keyId_createdAt_idx" ON "ApiRequestLog"("keyId", "createdAt");
CREATE INDEX "ApiRequestLog_tenantId_createdAt_idx" ON "ApiRequestLog"("tenantId", "createdAt");
CREATE INDEX "ApiRequestLog_createdAt_idx" ON "ApiRequestLog"("createdAt");

-- AddForeignKey
ALTER TABLE "ApiTenantKey" ADD CONSTRAINT "ApiTenantKey_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "ApiTenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
