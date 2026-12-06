import { webSearchConcurrent } from "#server/lib/webSearch";
import type { WebSearchResult } from "#server/lib/webSearch";
import {
  archiveSearchResults,
  getArchivedResults,
  normalizeKeyword,
  resultKey,
  touchArchived,
} from "#server/lib/searchArchive";
import {
  automaton_websearch_filter_keywords,
  SimpleAC,
} from "#server/lib/simpleAC";
import {
  isAllowedRequestSource,
  validateSearchKeyword,
} from "#server/lib/request-guard";
import { consumeDailyQuota } from "#server/lib/daily-quota";
import { getClientIp } from "#server/lib/client-ip";

const filterSearchResults = (
  items: WebSearchResult[],
  automaton: SimpleAC | null,
): WebSearchResult[] => {
  if (!automaton) return items;
  return items.filter((item) => {
    const haystack = item.title || "";
    return !automaton.hasMatch(haystack);
  });
};

export default defineEventHandler(async (event) => {
  const sourceAllowed = isAllowedRequestSource({
    host: getHeader(event, "x-forwarded-host") ?? getHeader(event, "host"),
    origin: getHeader(event, "origin"),
    referer: getHeader(event, "referer"),
  });

  if (!sourceAllowed) {
    throw createError({ statusCode: 403, message: "非法请求来源" });
  }

  const checked = validateSearchKeyword(getQuery(event).title);
  if (!checked.ok) {
    throw createError({ statusCode: 400, message: checked.message });
  }

  const quota = await consumeDailyQuota(
    "web-search",
    getClientIp(event),
    200,
  );
  if (!quota.allowed) {
    setResponseHeader(event, "retry-after", 3600);
    throw createError({
      statusCode: 429,
      message: "今日搜索次数已达上限，请明天再试",
    });
  }

  const keyword = checked.keyword;

  setHeader(event, "Content-Type", "text/event-stream");
  setHeader(event, "Cache-Control", "no-cache");
  setHeader(event, "Connection", "keep-alive");

  const nodeRes = event.node.res;
  nodeRes.statusCode = 200;

  // 浏览器断开时立即取消下游线路，避免继续空转消耗第三方额度
  const controller = new AbortController();
  event.node.req.on("close", () => controller.abort());

  const send = (data: any) => {
    nodeRes.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  send({ type: "start", keyword });

  const archiveKey = normalizeKeyword(keyword);
  const seen = new Set<string>();
  let sentCount = 0;

  // 同一链接可能来自多条线路，按网盘分享 ID 去重后再下发
  const deliver = (item: WebSearchResult): boolean => {
    const key = resultKey(item.url);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    // 显式列出对外的字段：内部标签（来源形态等）不能进入用户响应
    send({
      type: "result",
      data: {
        title: item.title,
        url: item.url,
        image: item.image,
        source: item.source,
        type: item.type,
      },
    });
    sentCount += 1;
    return true;
  };

  // 先把历史归档立即回放，用户无需等待第三方；归档不可用时不阻断搜索
  let archived: Awaited<ReturnType<typeof getArchivedResults>> = [];
  try {
    archived = await getArchivedResults(archiveKey);
  } catch (err) {
    console.warn("[搜索归档] 读取失败，降级为纯网络搜索：", err);
  }
  for (const row of archived) {
    deliver({
      title: row.title,
      url: row.url,
      image: row.image || undefined,
      source: row.source,
      type: row.panType as WebSearchResult["type"],
    });
  }
  touchArchived(archived.map((row) => row.id));

  const collected: WebSearchResult[] = [];

  try {
    // 归档负责先出结果，线路负责刷新：即使归档命中很多，也要按线路缓存周期更新，
    // 避免第三方临时分享过期后仍被长期回放。线路层有短时缓存兜底，不会每次打第三方。
    await webSearchConcurrent(
      keyword,
      (results) => {
        // 应用过滤词过滤（入缓存前过滤，保证缓存干净）
        const filteredItems = filterSearchResults(
          results,
          automaton_websearch_filter_keywords,
        );
        if (filteredItems.length === 0) return [];

        // 每个搜索源完成后立即发送结果
        for (const item of filteredItems) {
          if (deliver(item)) collected.push(item);
        }
      },
      controller.signal,
    );

    send({ type: "done", count: sentCount });
  } catch (err: any) {
    send({ type: "error", message: err.message || "搜索失败" });
  } finally {
    // 响应结束后异步沉淀，不阻塞用户拿结果
    if (collected.length > 0) {
      void archiveSearchResults(archiveKey, collected);
    }
    nodeRes.end();
  }
});
