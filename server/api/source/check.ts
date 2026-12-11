import { checkSourceLinks } from "#server/lib/source-check";
import { readJsonBodyLimited } from "#server/lib/read-body";
import { consumeDailyQuota } from "#server/lib/daily-quota";
import { getClientIp } from "#server/lib/client-ip";

export default defineEventHandler(async (event) => {
  if (event.method !== "POST") {
    throw createError({ statusCode: 405, message: "不支持的请求方法" });
  }

  const quota = await consumeDailyQuota(
    "source-check",
    getClientIp(event),
    300,
  );
  if (!quota.allowed) {
    setResponseHeader(event, "retry-after", 3600);
    throw createError({
      statusCode: 429,
      message: "今日检测次数已达上限，请明天再试",
    });
  }

  const body = await readJsonBodyLimited<{ ids?: unknown; urls?: unknown }>(
    event,
  );

  const result = await checkSourceLinks(body || {});

  if (result.success) {
    event.headers.set("cache-control", "no-cache");
  }

  return result;
});
