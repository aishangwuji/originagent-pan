import { prisma } from "#server/lib/prisma";
import { getRedisCache, setRedisCache } from "#server/lib/redis";
import { encryptUrl } from "#server/lib/crypto";
import { recordSearchCall } from "#server/lib/searchMetrics";
import { removeUrlsStrict, limitUnicodeString } from "#server/utils/source";
import { runProviderSearch } from "#server/lib/search";
import type { SearchConfig, LinkMode } from "#server/lib/search";

export interface WebSearchResult {
  title: string;
  url: string;
  image?: string;
  source: string;
  type: string;
  /** 内部标签，只用于缓存与归档策略，不写入接口响应 */
  mode?: LinkMode;
}

/** 单条线路的整体超时（含二次换链），线路可在 fixed_params 里用 line_timeout_ms 覆盖 */
const LINE_TIMEOUT_MS = 30_000;
const MAX_LINE_TIMEOUT_MS = 120_000;
/** 结果缓存时长：按「线路名 + 关键词」维度 */
const RESULT_CACHE_TTL_SEC = 120 * 60;

/** 读取线路自定义超时；缺省或非法时回退 30 秒 */
const resolveLineTimeout = (config: SearchConfig): number => {
  try {
    const fixed = JSON.parse(config.fixed_params || "{}");
    const value = Number(fixed?.line_timeout_ms);
    if (Number.isFinite(value) && value >= 5_000) {
      return Math.min(Math.round(value), MAX_LINE_TIMEOUT_MS);
    }
  } catch {
    // 配置不是合法 JSON 时按默认超时执行
  }
  return LINE_TIMEOUT_MS;
};

// 🔒 内存单飞互斥锁：阻断高并发下多个请求同时压榨同一个第三方爬虫源
const searchInflightLocks = new Map<string, Promise<WebSearchResult[]>>();

const withTimeout = <T>(
  promise: Promise<T>,
  timeoutMs: number,
): Promise<T | null> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  const settled = promise.finally(() => {
    if (timer) clearTimeout(timer);
  });
  return Promise.race([settled, timeout]);
};

/**
 * 执行单条线路：provider 内部超时 + 外部可取消。
 * 超时后主动 abort，避免下游请求在后台继续空转。
 */
const runLine = (
  config: SearchConfig,
  keyword: string,
  externalSignal?: AbortSignal,
  eagerResolve?: boolean,
): Promise<WebSearchResult[] | null> => {
  const timeoutMs = resolveLineTimeout(config);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const signal = externalSignal
    ? AbortSignal.any([externalSignal, controller.signal])
    : controller.signal;

  return withTimeout(
    runProviderSearch(config, keyword, {
      signal,
      timeoutMs,
      eagerResolve,
    }),
    timeoutMs,
  ).finally(() => clearTimeout(timer));
};

/** 管理端「测试线路」：与线上同一套 provider 实现 */
export const testWebSearchConfig = async (
  config: SearchConfig,
  keyword: string,
): Promise<WebSearchResult[]> => {
  // 测试时跳过延迟换链预算，直接返回全部真实链接便于核对
  return await runProviderSearch(config, keyword, {
    timeoutMs: resolveLineTimeout(config),
    eagerResolve: true,
  });
};

/**
 * 并发执行所有启用的线路，按线路完成顺序实时回调结果。
 *
 * @param signal 客户端断开时传入，用于取消下游请求
 * @returns 总结果数（含缓存命中）
 */
export async function webSearchConcurrent(
  keyword: string,
  onResult: (results: WebSearchResult[]) => void,
  signal?: AbortSignal,
  options: { eagerResolve?: boolean } = {},
): Promise<number> {
  const configs = await prisma.apiList.findMany({
    where: { status: 1 },
    orderBy: { weight: "desc" },
  });

  if (!configs.length) return 0;

  let totalCount = 0;
  // 并发池：同一时刻最多 5 条线路在跑，避免 socket 句柄被瞬间打满
  const BATCH_SIZE = 5;

  for (let i = 0; i < configs.length; i += BATCH_SIZE) {
    const chunk = configs.slice(i, i + BATCH_SIZE);

    const chunkPromises = chunk.map(async (config) => {
      if (signal?.aborted) return;

      const eager = Boolean(options.eagerResolve);
      // 延迟换链与直接换链的结果形态不同，缓存与单飞锁都必须隔离，
      // 否则机器接口可能读到用户搜索留下的延迟占位。
      const lockKey = `${eager ? "eager:" : ""}${config.name}:${keyword}`;
      const cacheKey = `webSearch:${lockKey}`;

      // 一级防御：同一线路同一关键词正在跑，共享同一个 Promise
      if (searchInflightLocks.has(lockKey)) {
        try {
          const sharedItems = await searchInflightLocks.get(lockKey)!;
          if (sharedItems && sharedItems.length > 0) {
            totalCount += sharedItems.length;
            onResult(sharedItems);
          }
        } catch {
          // 共享任务失败时允许本请求继续尝试
        }
        return;
      }

      const runSearchWorker = async (): Promise<WebSearchResult[]> => {
        // 二级防御：Redis 缓存
        const cached = await getRedisCache<WebSearchResult[]>(cacheKey);
        if (cached) return cached;

        const startedAt = Date.now();
        let items: WebSearchResult[] | null;
        try {
          items = await runLine(
            config,
            keyword,
            signal,
            options.eagerResolve,
          );
        } catch (err: any) {
          if (!signal?.aborted) {
            recordSearchCall({
              apiId: config.id,
              name: config.name,
              type: config.type,
              success: false,
              durationMs: Date.now() - startedAt,
              error: err?.message || "请求异常",
            });
          }
          throw err;
        }

        if (!items) {
          // runLine 内部超时后返回 null；客户端主动断开不算线路故障
          if (!signal?.aborted) {
            recordSearchCall({
              apiId: config.id,
              name: config.name,
              type: config.type,
              success: false,
              durationMs: Date.now() - startedAt,
              error: "请求超时",
            });
          }
          return [];
        }

        recordSearchCall({
          apiId: config.id,
          name: config.name,
          type: config.type,
          success: true,
          durationMs: Date.now() - startedAt,
          resultCount: items.length,
        });

        if (items.length === 0) return [];

        // 入缓存前统一清洗标题并加密链接
        await Promise.all(
          items.map(async (item) => {
            item.title = limitUnicodeString(removeUrlsStrict(item.title));
            item.url = await encryptUrl(item.url);
          }),
        );

        await setRedisCache(cacheKey, items, RESULT_CACHE_TTL_SEC);
        return items;
      };

      const workerPromise = runSearchWorker();
      searchInflightLocks.set(lockKey, workerPromise);

      try {
        const finalItems = await workerPromise;
        if (finalItems && finalItems.length > 0) {
          totalCount += finalItems.length;
          onResult(finalItems);
        }
      } catch (err: any) {
        // 客户端主动断开导致的取消不必记成线路故障
        if (signal?.aborted) return;
        console.error(
          `搜索引擎线路 [${config.name}] 发生故障：${err?.message || err}`,
        );
      } finally {
        searchInflightLocks.delete(lockKey);
      }
    });

    await Promise.allSettled(chunkPromises);
  }

  return totalCount;
}
