-- Agent 自动化运维：独立令牌与审计日志。
-- 令牌明文不入库，仅保存查找 ID、随机盐与 SHA-256(完整令牌 + 盐)。

CREATE TABLE "AgentToken" (
    "id" VARCHAR(32) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "tokenPrefix" VARCHAR(24) NOT NULL,
    "tokenHash" VARCHAR(64) NOT NULL,
    "tokenSalt" VARCHAR(32) NOT NULL,
    "scopes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "expiresAt" TIMESTAMPTZ(3),
    "revokedAt" TIMESTAMPTZ(3),
    "lastUsedAt" TIMESTAMPTZ(3),
    "createdBy" VARCHAR(50) NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3),

    CONSTRAINT "AgentToken_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AgentToken_tokenPrefix_key" ON "AgentToken"("tokenPrefix");
CREATE INDEX "AgentToken_revokedAt_idx" ON "AgentToken"("revokedAt");
CREATE INDEX "AgentToken_createdAt_idx" ON "AgentToken"("createdAt");

CREATE TABLE "AgentAuditLog" (
    "id" VARCHAR(32) NOT NULL,
    "tokenId" VARCHAR(32) NOT NULL DEFAULT '',
    "tokenName" VARCHAR(100) NOT NULL DEFAULT '',
    "method" VARCHAR(10) NOT NULL,
    "path" VARCHAR(200) NOT NULL,
    "scope" VARCHAR(40) NOT NULL DEFAULT '',
    "action" VARCHAR(60) NOT NULL DEFAULT '',
    "statusCode" INTEGER NOT NULL DEFAULT 200,
    "durationMs" INTEGER NOT NULL DEFAULT 0,
    "ipHash" VARCHAR(32) NOT NULL DEFAULT '',
    "taskGoal" VARCHAR(200) NOT NULL DEFAULT '',
    "targetType" VARCHAR(40) NOT NULL DEFAULT '',
    "targetId" VARCHAR(64) NOT NULL DEFAULT '',
    "before" JSONB,
    "after" JSONB,
    "error" VARCHAR(300) NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentAuditLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AgentAuditLog_tokenId_createdAt_idx" ON "AgentAuditLog"("tokenId", "createdAt");
CREATE INDEX "AgentAuditLog_createdAt_idx" ON "AgentAuditLog"("createdAt");
CREATE INDEX "AgentAuditLog_statusCode_createdAt_idx" ON "AgentAuditLog"("statusCode", "createdAt");
