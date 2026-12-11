import { readJsonBodyLimited } from "#server/lib/read-body";
import { OpenApiError } from "#server/lib/openapi/errors";
import { defineOpenApiHandler } from "#server/lib/openapi/handler";
import { checkSourceLinks } from "#server/lib/source-check";

interface CheckBody {
  ids?: unknown;
  urls?: unknown;
}

export default defineOpenApiHandler(
  { action: "check", scope: "check:read" },
  async (event) => {
    const body = await readJsonBodyLimited<CheckBody>(event);
    if (!body || typeof body !== "object") {
      throw new OpenApiError(400, "invalid_input", "请求体必须是 JSON 对象");
    }

    const result = await checkSourceLinks(body);
    if (!result.success) {
      throw new OpenApiError(
        400,
        "invalid_input",
        result.message || "没有有效的链接",
      );
    }

    return {
      statuses: result.statuses || {},
      ...(result.message ? { message: result.message } : {}),
    };
  },
);
