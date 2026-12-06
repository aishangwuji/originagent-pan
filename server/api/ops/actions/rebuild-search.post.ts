/**
 * 触发全文索引重建（异步）。
 *
 * dryRun 只返回当前状态；重复触发返回 409。
 * 与后台管理共用进程级任务单例，避免两个入口并发重建同一份索引。
 */
import {
  getRebuildStatus,
  rebuildTasks,
} from "#server/lib/rebuild-search";
import { defineOpsHandler, setAuditDraft } from "#server/lib/ops/handler";
import { OpsError } from "#server/lib/ops/errors";
import { enforceRateLimit } from "#server/lib/ops/rate-limit";
import {
  optionalBoolean,
  readJsonBody,
  requiredEnum,
} from "#server/lib/ops/validate";

const LIMIT = 3;
const WINDOW_SEC = 600;
const PREVIEW_LIMIT = 30;
const PREVIEW_WINDOW_SEC = 60;

const LABELS = { music: "音乐", source: "资源" } as const;

export default defineOpsHandler(
  { scope: "ops:trigger", action: "actions.rebuild-search" },
  async (event, agent) => {
    const body = await readJsonBody(event);
    const resource = requiredEnum(body.resource, "resource", [
      "music",
      "source",
    ] as const);
    const all = optionalBoolean(body.all, "all");
    const dryRun = optionalBoolean(body.dryRun, "dryRun");

    if (dryRun) {
      await enforceRateLimit(
        "rebuild-preview",
        agent.id,
        PREVIEW_LIMIT,
        PREVIEW_WINDOW_SEC,
      );
      const current = await getRebuildStatus(resource);
      return { dryRun: true, resource, current };
    }

    await enforceRateLimit("rebuild", agent.id, LIMIT, WINDOW_SEC);

    if (!rebuildTasks[resource].start(all)) {
      throw new OpsError(
        409,
        "conflict",
        `当前已有${LABELS[resource]}全文索引重建任务在后台运行中，请勿重复触发`,
      );
    }

    setAuditDraft(event, {
      targetType: "search-index",
      targetId: resource,
      after: { all },
    });

    return {
      dryRun: false,
      resource,
      all,
      message: "重建任务已在后台启动，请通过状态接口关注进度",
    };
  },
);
