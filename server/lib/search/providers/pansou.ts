import axios from "axios";
import type { SearchProvider, RawSearchResult } from "../types";
import { getByPath, parseJsonObject } from "../mapping";
import { buildBaseHeaders } from "../http";
import { resolveEnvRefs } from "../env";

interface PanSouItem {
  title?: string;
  name?: string;
  note?: string;
  url?: string;
  link?: string;
  image?: string;
  images?: unknown[];
  [key: string]: unknown;
}

/**
 * 本站能展示的网盘类型。
 *
 * PanSou 还支持磁力、ed2k、PikPak 等，但本站没有对应的转存/筛选能力，
 * 主动排除可以避免用户点到无法处理的链接。
 */
const PANSOU_CLOUD_TYPES = [
  "baidu",
  "aliyun",
  "quark",
  "tianyi",
  "uc",
  "mobile",
  "115",
  "123",
  "xunlei",
  "guangya",
];

/** 单次响应最多取多少条，避免异常大的返回把进程拖住 */
const MAX_PANSOU_RESULTS = 500;

export const pansouProvider: SearchProvider = {
  meta: {
    key: "pansou",
    label: "PanSou",
    description:
      "PanSou 聚合接口：一次返回按网盘类型聚合的真实链接，支持令牌与图片加速域名。",
    configMode: "json",
  },

  async search({ keyword, config, signal, timeoutMs }) {
    const fixed = resolveEnvRefs(parseJsonObject(config.fixed_params));
    const token = String(fixed.token || "");
    const imageProxy = String(fixed.image_proxy || "");
    const count = Math.max(
      1,
      Math.min(Number(config.count) || 10, MAX_PANSOU_RESULTS),
    );
    const method = (config.method || "POST").toLowerCase();

    const headers: Record<string, string> = {
      ...buildBaseHeaders(),
      "Content-Type": "application/json",
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    const body = {
      kw: keyword,
      cloud_types: PANSOU_CLOUD_TYPES,
      src: "all",
      res: "merged_by_type",
      ext: { is_all: true },
    };

    const response = await axios({
      method,
      url: config.url,
      headers,
      ...(method === "get" ? { params: body } : { data: body }),
      timeout: timeoutMs,
      signal,
    });

    const merged =
      (getByPath(response.data, "data.merged_by_type") as Record<
        string,
        PanSouItem[]
      >) || {};

    const groups = Object.values(merged).filter(
      (items): items is PanSouItem[] => Array.isArray(items),
    );
    const results: RawSearchResult[] = [];

    // 按类型轮流取，避免排在前面的类型先占满名额、把后面的类型整类挤掉
    let cursor = 0;
    while (results.length < count) {
      let advanced = false;
      for (const group of groups) {
        if (results.length >= count) break;
        const item = group[cursor];
        if (!item) continue;
        advanced = true;

        const title = String(item.note || item.name || item.title || "");
        const link = String(item.url || item.link || "");
        let image = item.image ? String(item.image) : undefined;
        if (!image && Array.isArray(item.images) && item.images.length > 0) {
          const first = item.images[0] as any;
          image = String(
            typeof first === "string" ? first : first?.url || first?.src || "",
          );
        }
        if (image && imageProxy) image = imageProxy + image;
        if (title && link) results.push({ title, url: link, image });
      }
      if (!advanced) break;
      cursor += 1;
    }

    return results;
  },
};
