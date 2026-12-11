/**
 * 按资源 ID 换取可用分享链接。
 *
 * 两步式服务的第二步：租户先从检索结果里挑 id，再请求换链。
 * 复用站内 /api/source/geturl 的转存实现（transferShareUrl），
 * 但跳过人机验证与「按 IP 的 10 次/天」兜底限流 —— 开放 API 的配额由 Key 维度负责。
 */
import type { H3Event } from "h3";
import { prisma } from "#server/lib/prisma";
import { getRedisCache } from "#server/lib/redis";
import { transferShareUrl } from "#server/api/source/geturl";
import {
  normalizeShareUrl,
  parseShareUrl,
} from "#server/lib/pan/share-url";
import { getStorageType } from "#shared/utils";
import { OpenApiError } from "./errors";

type TransferResult = Awaited<ReturnType<typeof transferShareUrl>>;

export interface ResolvedSourceLink {
  id: string;
  title: string;
  url: string;
  pan_type: string;
  transferred: boolean;
  cache: "redis" | "inflight" | "fresh" | "self" | "original";
}

const inflight = new Map<string, Promise<TransferResult>>();

export async function resolveSourceLink(
  event: H3Event,
  id: string,
): Promise<ResolvedSourceLink> {
  const source = await prisma.source.findUnique({
    select: {
      id: true,
      title: true,
      url: true,
      status: true,
      isSelf: true,
    },
    where: { id },
  });
  if (!source || source.status === 0) {
    throw new OpenApiError(404, "not_found", "资源不存在或已被删除");
  }
  if (!source.url) {
    throw new OpenApiError(404, "not_found", "资源链接为空");
  }

  const base = {
    id: source.id,
    title: source.title,
    pan_type: getStorageType(source.url),
  };

  if (source.isSelf) {
    return { ...base, url: source.url, transferred: false, cache: "self" };
  }

  const cacheKey = `source:id:${source.id}`;
  const cached = await getRedisCache<string>(cacheKey);
  if (cached) {
    return { ...base, url: cached, transferred: true, cache: "redis" };
  }

  const running = inflight.get(cacheKey);
  if (running) {
    const result = await running;
    return {
      ...base,
      url: result.url,
      transferred: result.transferred,
      cache: "inflight",
    };
  }

  const sourceUrl = normalizeShareUrl(source.url);
  const { type, fid, passcode } = parseShareUrl(sourceUrl);

  if (type === "unknown" || !fid) {
    return {
      ...base,
      url: sourceUrl,
      transferred: false,
      cache: "original",
    };
  }

  const promise = transferShareUrl(event, sourceUrl, type, fid, passcode, id);
  inflight.set(cacheKey, promise);
  try {
    const result = await promise;
    return {
      ...base,
      url: result.url,
      transferred: result.transferred,
      cache: result.transferred ? "fresh" : "original",
    };
  } finally {
    inflight.delete(cacheKey);
  }
}
