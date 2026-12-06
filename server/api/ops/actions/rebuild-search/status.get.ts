/**
 * 查询全文索引重建进度。
 */
import { getRebuildStatus } from "#server/lib/rebuild-search";
import { defineOpsHandler } from "#server/lib/ops/handler";
import { queryString, requiredEnum } from "#server/lib/ops/validate";

export default defineOpsHandler(
  { scope: "ops:trigger", action: "actions.rebuild-status" },
  async (event) => {
    const query = getQuery(event);
    const resourceText = queryString(query, "resource", 10) || "music";
    const resource = requiredEnum(resourceText, "resource", [
      "music",
      "source",
    ] as const);

    return { resource, ...(await getRebuildStatus(resource)) };
  },
);
