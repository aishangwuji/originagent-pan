import { prisma } from "#server/lib/prisma";
import { decryptUrls } from "#server/lib/crypto";
import {
  getRedisCacheMany,
  setRedisCacheMany,
} from "#server/lib/redis";
import {
  checkLinkStatuses,
  type PanCheckLinkStatus,
} from "#server/lib/pan-check";
import { isDeferredSearchUrl } from "#server/lib/search/providers/api";

// 有效链接状态缓存 2 小时（key 为前端传入的原始标识：id 或加密后的 url）
const LINK_STATUS_CACHE_TTL = 60 * 60 * 2;
/** 单次请求允许检测的最大链接数 */
export const MAX_CHECK_LINKS = 20;
const idCacheKey = (id: string) => `pancheck:status:id:${id}`;
const urlCacheKey = (url: string) => `pancheck:status:url:${url}`;

export interface CheckLinksResult {
  success: boolean;
  statuses?: Record<string, PanCheckLinkStatus>;
  message?: string;
}

/** 取出数组中的字符串项，过滤掉 null / 对象等脏数据并去重 */
const sanitizeInputs = (input: unknown): string[] => {
  if (!Array.isArray(input)) return [];
  return [
    ...new Set(
      input.filter((v): v is string => typeof v === "string" && v.length > 0),
    ),
  ];
};

/**
 * 批量检测网盘链接有效性。
 *
 * 输入已在调用方按体积限制解析为对象；本函数只做业务校验、缓存与上游检测。
 * 数量上限在任何昂贵操作（读缓存 / 查库 / 解密）之前拦截。
 */
export async function checkSourceLinks(body: {
  ids?: unknown;
  urls?: unknown;
}): Promise<CheckLinksResult> {
  const idInputs = sanitizeInputs(body?.ids);
  const urlInputs = sanitizeInputs(body?.urls);

  const input = idInputs.length > 0 ? idInputs : urlInputs;
  if (input.length > MAX_CHECK_LINKS) {
    return {
      success: false,
      message: `请求检测链接过多，单次最多 ${MAX_CHECK_LINKS} 个`,
    };
  }

  // 按原始标识回填检测状态，前端可直接按 id/url 取值
  const statuses: Record<string, PanCheckLinkStatus> = {};

  // 待检测的链接：[真实网盘链接, 前端传入的原始标识（id 或加密后的 url）, 缓存 key]
  const pendingCheck: [string, string, string][] = [];

  if (idInputs.length > 0) {
    // 一次 mget 读全部缓存，命中 valid 的 id 无需查库
    const cachedList = await getRedisCacheMany<PanCheckLinkStatus>(
      idInputs.map(idCacheKey),
    );
    const missedIds = idInputs.filter((id, i) => {
      if (cachedList[i] === "valid") {
        statuses[id] = "valid";
        return false;
      }
      return true;
    });

    if (missedIds.length > 0) {
      // 从数据库查询 URL
      const sources = await prisma.source.findMany({
        where: { id: { in: missedIds } },
        select: { id: true, url: true },
      });
      for (const s of sources) {
        if (s.url) {
          pendingCheck.push([s.url, s.id, idCacheKey(s.id)]);
        }
      }
    }
  } else if (urlInputs.length > 0) {
    // 一次 mget 读全部缓存，命中 valid 的 url 无需解密
    const cachedList = await getRedisCacheMany<PanCheckLinkStatus>(
      urlInputs.map(urlCacheKey),
    );
    const missedUrls = urlInputs.filter((u, i) => {
      if (cachedList[i] === "valid") {
        statuses[u] = "valid";
        return false;
      }
      return true;
    });

    if (missedUrls.length > 0) {
      // 解密 URL，原始加密串作为回填标识。
      // 批量解密只准备一次 AES 密钥材料，逐个 decryptUrl 会重复 N 次 importKey。
      const decryptedList = await decryptUrls(missedUrls);
      missedUrls.forEach((u, i) => {
        const decrypted = decryptedList[i];
        if (!decrypted) return;
        // 延迟换链占位符还没有真实链接，不送检测服务
        if (isDeferredSearchUrl(decrypted)) {
          statuses[u] = "unknown";
          return;
        }
        pendingCheck.push([decrypted, u, urlCacheKey(u)]);
      });
    }
  }

  // 兜底校验（上面已按输入量拦截，正常不会触发）
  if (Object.keys(statuses).length + pendingCheck.length > MAX_CHECK_LINKS) {
    return { success: false, message: "请求检测链接过多" };
  }

  if (Object.keys(statuses).length === 0 && pendingCheck.length === 0) {
    return { success: false, message: "没有有效的链接" };
  }

  if (pendingCheck.length > 0) {
    const outcome = await checkLinkStatuses(
      pendingCheck.map(([link]) => link),
    );
    if (!outcome.available) {
      // 缓存未命中的部分检测失败；若全部命中缓存则仍返回成功
      if (Object.keys(statuses).length === 0) {
        return { success: false, message: "检测失败或未配置检测服务" };
      }
      return {
        success: true,
        statuses,
        message: "部分链接检测失败或未配置检测服务",
      };
    }

    // 仅缓存有效链接，失效链接不缓存以便下次重新检测
    const cacheEntries: {
      key: string;
      value: PanCheckLinkStatus;
      ttlSeconds: number;
    }[] = [];

    for (const [link, key, cacheKey] of pendingCheck) {
      const status = outcome.statuses.get(link.trim()) || "unknown";
      statuses[key] = status;
      if (status === "valid") {
        cacheEntries.push({
          key: cacheKey,
          value: status,
          ttlSeconds: LINK_STATUS_CACHE_TTL,
        });
      }
    }

    // 一次 pipeline 提交，避免逐个 setRedisCache 的 N 次 RTT
    if (cacheEntries.length > 0) {
      await setRedisCacheMany(cacheEntries);
    }
  }

  return { success: true, statuses };
}
