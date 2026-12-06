import type { WebSearchResult } from "#server/lib/webSearch";
import { webSearchConcurrent } from "#server/lib/webSearch";
import { resultKey } from "#server/lib/searchArchive";
import {
  extractBearerToken,
  verifyInternalToken,
} from "#server/lib/internal-search-auth";
import { validateSearchKeyword } from "#server/lib/request-guard";

/** 内部接口整体超时：第三方线路并发跑完后一次性返回 */
const SEARCH_TIMEOUT_MS = 45_000;

/**
 * 内部搜索接口（供自有工具/Skill 调用）
 *
 * 不经过来源校验与 shield 限流，仅用固定令牌鉴权；令牌来自
 * runtimeConfig.internalSearchToken（环境变量 NUXT_INTERNAL_SEARCH_TOKEN）。
 * 返回普通 JSON，不返回 SSE。
 */
export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig(event);
  const tokenCheck = verifyInternalToken(
    config.internalSearchToken,
    extractBearerToken(getHeader(event, "authorization")),
  );

  if (!tokenCheck.ok) {
    throw createError({
      statusCode: tokenCheck.statusCode,
      message: tokenCheck.message,
    });
  }

  const checked = validateSearchKeyword(getQuery(event).title);
  if (!checked.ok) {
    throw createError({ statusCode: 400, message: checked.message });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
  const seen = new Set<string>();
  const results: WebSearchResult[] = [];

  try {
    await webSearchConcurrent(
      checked.keyword,
      (items) => {
        for (const item of items) {
          const key = resultKey(item.url);
          if (seen.has(key)) continue;
          seen.add(key);
          // 只返回对外字段，内部标签不进入响应
          results.push({
            title: item.title,
            url: item.url,
            image: item.image,
            source: item.source,
            type: item.type,
          });
        }
      },
      controller.signal,
      // 机器对机器调用没有“点击”这一步，必须直接返回可用链接
      { eagerResolve: true },
    );
  } catch (err) {
    if (results.length === 0) {
      throw createError({ statusCode: 502, message: "搜索失败" });
    }
  } finally {
    clearTimeout(timer);
  }

  return {
    keyword: checked.keyword,
    count: results.length,
    partial: controller.signal.aborted,
    results,
  };
});
