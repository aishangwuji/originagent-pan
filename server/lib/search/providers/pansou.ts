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
    const count = Math.max(1, Number(config.count) || 10);
    const method = (config.method || "POST").toLowerCase();

    const headers: Record<string, string> = {
      ...buildBaseHeaders(),
      "Content-Type": "application/json",
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    const body = {
      kw: keyword,
      cloud_types: ["quark", "baidu", "uc", "xunlei", "guangya", "mobile"],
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

    const results: RawSearchResult[] = [];
    for (const items of Object.values(merged)) {
      if (!Array.isArray(items)) continue;
      for (const item of items) {
        if (results.length >= count) break;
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
      if (results.length >= count) break;
    }

    return results;
  },
};
