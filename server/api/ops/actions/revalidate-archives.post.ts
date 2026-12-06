/**
 * 触发一轮归档链接复检。
 *
 * dryRun 只返回当前待检数量；真正执行时单轮最多 80 条，
 * 与定时任务共用同一套筛选条件和同一把分布式锁。
 */
import { acquireLock } from "#server/lib/lock";
import {
  countPendingRevalidations,
  REVALIDATE_BATCH_SIZE,
  REVALIDATE_LOCK_KEY,
  revalidateArchivedLinks,
} from "#server/lib/searchArchive";
import { defineOpsHandler, setAuditDraft } from "#server/lib/ops/handler";
import { OpsError } from "#server/lib/ops/errors";
import { enforceRateLimit } from "#server/lib/ops/rate-limit";
import {
  optionalBoolean,
  readJsonBody,
  requiredInt,
} from "#server/lib/ops/validate";

const LIMIT = 3;
const WINDOW_SEC = 600;
const PREVIEW_LIMIT = 30;
const PREVIEW_WINDOW_SEC = 60;
const LOCK_TTL_SEC = 540;

/** 同一进程内先串行化，Redis 不可用时也不至于并发重复累计失效次数 */
let isRevalidating = false;

export default defineOpsHandler(
  { scope: "ops:trigger", action: "actions.revalidate-archives" },
  async (event, agent) => {
    const body = await readJsonBody(event);
    const dryRun = optionalBoolean(body.dryRun, "dryRun");
    const limit =
      body.limit === undefined
        ? undefined
        : requiredInt(body.limit, "limit", {
            min: 1,
            max: REVALIDATE_BATCH_SIZE,
          });

    if (dryRun) {
      await enforceRateLimit(
        "revalidate-preview",
        agent.id,
        PREVIEW_LIMIT,
        PREVIEW_WINDOW_SEC,
      );
      const pending = await countPendingRevalidations();
      setAuditDraft(event, {
        targetType: "search-archive",
        after: { dryRun: true, pending },
      });
      return { dryRun: true, pending };
    }

    await enforceRateLimit("revalidate", agent.id, LIMIT, WINDOW_SEC);

    if (isRevalidating) {
      throw new OpsError(409, "conflict", "已有归档复检任务在运行中");
    }
    isRevalidating = true;

    const lock = await acquireLock(REVALIDATE_LOCK_KEY, {
      ttlSeconds: LOCK_TTL_SEC,
    });
    if (!lock.acquired) {
      isRevalidating = false;
      if (lock.reason === "locked") {
        throw new OpsError(409, "conflict", "已有归档复检任务在运行中");
      }
      // Redis 不可用时与定时任务策略一致：降级执行，仅失去跨实例协调
      console.warn("[ops:revalidate] Redis 不可用，降级为单实例执行");
    }

    try {
      const summary = await revalidateArchivedLinks({ limit });

      if (summary.skipped) {
        throw new OpsError(
          502,
          "upstream_error",
          "链接检测服务不可用，本轮未做任何判定",
        );
      }

      setAuditDraft(event, {
        targetType: "search-archive",
        after: { ...summary },
      });

      return { dryRun: false, ...summary };
    } finally {
      isRevalidating = false;
      if (lock.acquired) await lock.lock.release();
    }
  },
);
