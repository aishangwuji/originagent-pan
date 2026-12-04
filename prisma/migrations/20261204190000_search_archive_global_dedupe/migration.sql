-- 一条分享只保留一行；关键词改为数组，命中的任意词都可回放

ALTER TABLE "SearchArchive" ADD COLUMN "keywords" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
UPDATE "SearchArchive" SET "keywords" = ARRAY["keyword"];

-- 合并同一分享的多关键词旧记录：关键词取并集、热度求和
UPDATE "SearchArchive" s
SET "keywords" = d.keywords,
    "hitCount" = d.hits
FROM (
  SELECT "urlHash",
         ARRAY(SELECT DISTINCT unnest(array_agg("keyword"))) AS keywords,
         sum("hitCount") AS hits
  FROM "SearchArchive"
  GROUP BY "urlHash"
) d
WHERE s."urlHash" = d."urlHash";

-- 每个分享只保留 lastSeenAt 最新的一行（同时间按 id 决胜）
DELETE FROM "SearchArchive" s
WHERE EXISTS (
  SELECT 1
  FROM "SearchArchive" k
  WHERE k."urlHash" = s."urlHash"
    AND (k."lastSeenAt", k.id) > (s."lastSeenAt", s.id)
);

DROP INDEX "SearchArchive_keyword_urlHash_key";
DROP INDEX "SearchArchive_keyword_status_lastSeenAt_idx";

CREATE UNIQUE INDEX "SearchArchive_urlHash_key" ON "SearchArchive"("urlHash");
CREATE INDEX "SearchArchive_keywords_idx" ON "SearchArchive" USING GIN ("keywords");
CREATE INDEX "SearchArchive_status_lastSeenAt_idx" ON "SearchArchive"("status", "lastSeenAt");

ALTER TABLE "SearchArchive" DROP COLUMN "keyword";

ALTER TABLE "SearchArchive" DROP COLUMN "keyword";
