/**
 * 用固定测试词实测一条线路。
 *
 * - 只调用后台已配置的地址，不接受调用方传入 URL，避免 SSRF。
 * - 高成本动作：每令牌 10 次/分钟。
 * - 返回条数、耗时与少量标题，不批量回传第三方链接。
 */
import { prisma } from "#server/lib/prisma";
import { testWebSearchConfig } from "#server/lib/webSearch";
import { defineOpsHandler, setAuditDraft } from "#server/lib/ops/handler";
import { OpsError } from "#server/lib/ops/errors";
import { enforceRateLimit } from "#server/lib/ops/rate-limit";
import { toSearchConfig } from "#server/lib/ops/search-line";
import { optionalString, readJsonBody } from "#server/lib/ops/validate";

const DEFAULT_KEYWORD = "凡人";
const TEST_LIMIT = 10;
const TEST_WINDOW_SEC = 60;
const SAMPLE_SIZE = 5;

export default defineOpsHandler(
  { scope: "ops:trigger", action: "lines.test" },
  async (event, agent) => {
    const id = getRouterParam(event, "id");
    if (!id) throw new OpsError(400, "invalid_input", "缺少线路 ID");

    await enforceRateLimit("line-test", agent.id, TEST_LIMIT, TEST_WINDOW_SEC);

    const row = await prisma.apiList.findUnique({ where: { id } });
    if (!row) throw new OpsError(404, "not_found", "线路不存在");

    const body = await readJsonBody(event);
    const keyword =
      optionalString(body.keyword, "keyword", { max: 30 }) || DEFAULT_KEYWORD;

    setAuditDraft(event, { targetType: "search-line", targetId: id });

    const startedAt = Date.now();
    try {
      const results = await testWebSearchConfig(toSearchConfig(row), keyword);
      return {
        id,
        name: row.name,
        keyword,
        success: true,
        count: results.length,
        durationMs: Date.now() - startedAt,
        sampleTitles: results.slice(0, SAMPLE_SIZE).map((item) => item.title),
      };
    } catch (err) {
      const message = String((err as Error)?.message || err).slice(0, 200);
      // HTTP 仍为 200（软失败契约），但审计必须留下失败原因。
      setAuditDraft(event, { error: message });
      return {
        id,
        name: row.name,
        keyword,
        success: false,
        count: 0,
        durationMs: Date.now() - startedAt,
        error: message,
      };
    }
  },
);
