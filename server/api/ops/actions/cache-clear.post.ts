/**
 * 清理 Nitro 缓存。
 *
 * dryRun 只统计键数量，不删除；真正执行时先 clear，再逐个兜底删除。
 * 高成本动作：每令牌 5 次/10 分钟。
 */
import { defineOpsHandler, setAuditDraft } from "#server/lib/ops/handler";
import { enforceRateLimit } from "#server/lib/ops/rate-limit";
import { optionalBoolean, readJsonBody } from "#server/lib/ops/validate";

const LIMIT = 5;
const WINDOW_SEC = 600;
const PREVIEW_LIMIT = 30;
const PREVIEW_WINDOW_SEC = 60;

export default defineOpsHandler(
  { scope: "ops:trigger", action: "actions.cache-clear" },
  async (event, agent) => {
    const body = await readJsonBody(event);
    const dryRun = optionalBoolean(body.dryRun, "dryRun");

    if (dryRun) {
      await enforceRateLimit(
        "cache-clear-preview",
        agent.id,
        PREVIEW_LIMIT,
        PREVIEW_WINDOW_SEC,
      );
    } else {
      await enforceRateLimit("cache-clear", agent.id, LIMIT, WINDOW_SEC);
    }

    const storage = useStorage("cache:");
    const keys = await storage.getKeys();

    if (!dryRun) {
      await storage.clear();
      for (const key of keys) {
        await storage.removeItem(key);
      }
    }

    setAuditDraft(event, {
      targetType: "cache",
      after: { dryRun, keys: keys.length },
    });

    return { dryRun, keys: keys.length, cleared: dryRun ? 0 : keys.length };
  },
);
