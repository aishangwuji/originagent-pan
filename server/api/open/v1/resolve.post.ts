import { readJsonBodyLimited } from "#server/lib/read-body";
import { OpenApiError } from "#server/lib/openapi/errors";
import { defineOpenApiHandler } from "#server/lib/openapi/handler";
import { resolveSourceLink } from "#server/lib/openapi/resolve";

interface ResolveBody {
  id?: unknown;
}

export default defineOpenApiHandler(
  { action: "resolve", scope: "resolve:read" },
  async (event) => {
    const body = await readJsonBodyLimited<ResolveBody>(event);
    const id =
      typeof body?.id === "string" ? body.id.trim().slice(0, 64) : "";
    if (!id) {
      throw new OpenApiError(400, "invalid_input", "缺少资源 id");
    }

    const resolved = await resolveSourceLink(event, id);
    return {
      id: resolved.id,
      title: resolved.title,
      url: resolved.url,
      pan_type: resolved.pan_type,
      transferred: resolved.transferred,
      cache: resolved.cache,
    };
  },
);
