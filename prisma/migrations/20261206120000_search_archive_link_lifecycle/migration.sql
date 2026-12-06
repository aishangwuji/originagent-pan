-- 归档链接生命周期：内部记录来源形态、最近有效核验时间与最近尝试时间。
-- sourceKind 只在服务端使用，不对外返回：
--   direct  = 聚合直链（如 PanSou / 网页抓取）
--   resolve = 需要二次换链的线路（可能依赖对方转存）
--   unknown = 历史数据或无法识别的来源
ALTER TABLE "SearchArchive" ADD COLUMN "sourceKind" VARCHAR(16) NOT NULL DEFAULT 'unknown';
ALTER TABLE "SearchArchive" ADD COLUMN "lastCheckedAt" TIMESTAMPTZ(3);
ALTER TABLE "SearchArchive" ADD COLUMN "lastAttemptAt" TIMESTAMPTZ(3);

-- 历史归档写入时都经过一次有效性检测，用 lastSeenAt 作为首次核验时间
UPDATE "SearchArchive"
SET "lastCheckedAt" = "lastSeenAt",
    "lastAttemptAt" = "lastSeenAt";

CREATE INDEX "SearchArchive_status_lastAttemptAt_idx" ON "SearchArchive"("status", "lastAttemptAt");
CREATE INDEX "SearchArchive_status_sourceKind_lastAttemptAt_idx" ON "SearchArchive"("status", "sourceKind", "lastAttemptAt");
