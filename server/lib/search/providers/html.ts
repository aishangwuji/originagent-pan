import * as cheerio from "cheerio";
import axios from "axios";
import type { SearchProvider, RawSearchResult } from "../types";
import { interpolateString, parseJsonObject } from "../mapping";
import { buildBaseHeaders } from "../http";
import { resolveEnvRefs } from "../env";

const PAN_URL_PATTERNS = [
  /https?:\/\/pan\.quark\.cn\/s\/[a-zA-Z0-9_-]+(?:\?pwd=[a-zA-Z0-9]{4})?/gi,
  /https?:\/\/pan\.baidu\.com\/s\/[a-zA-Z0-9_-]+(?:(?:\?|&)pwd=[a-zA-Z0-9]{4})?/gi,
  /https?:\/\/(?:drive|fast)\.uc\.cn\/s\/[a-zA-Z0-9_-]+(?:\?pwd=[a-zA-Z0-9]{4})?/gi,
  /https?:\/\/pan\.xunlei\.com\/s\/[a-zA-Z0-9_-]+(?:\?pwd=[a-zA-Z0-9]{4})?/gi,
  /https?:\/\/www\.(?:alipan|aliyundrive)\.com\/s\/[?&=a-zA-Z0-9_-]+/gi,
  /https?:\/\/www\.(?:123pan|123684|123865|123912)\.(?:com|cn)\/s\/[?&=a-zA-Z0-9_-]+/gi,
  /https?:\/\/cloud\.189\.cn\/(?:t\/|web\/share\?code=)[?&=a-zA-Z0-9_-]+/gi,
  /https?:\/\/(?:cai)?yun\.139\.com\/(?:shareweb\/#\/)?w\/i\/[?&=a-zA-Z0-9_-]+/gi,
  /https?:\/\/115(?:cdn)?\.com\/s\/[a-zA-Z0-9_-]+(?:\?(?:password|pwd)=[a-zA-Z0-9]{4})?/gi,
  /https?:\/\/(?:www\.)?guangyapan\.com\/s\/[?&=a-zA-Z0-9_-]+/gi,
];

export const extractPanUrl = (text: string): string => {
  for (const pattern of PAN_URL_PATTERNS) {
    const match = text.match(pattern);
    if (match) return match[0];
  }
  return "";
};

const fetchHtml = async (
  url: string,
  headers?: Record<string, string>,
  signal?: AbortSignal,
): Promise<string> => {
  const response = await axios({
    url,
    method: "get",
    headers: buildBaseHeaders(headers),
    responseType: "text",
    timeout: 30_000,
    signal,
  });
  return response.data;
};

export const htmlProvider: SearchProvider = {
  meta: {
    key: "html",
    label: "网页爬虫",
    description:
      "按 CSS 选择器抓取搜索结果页；支持进入详情页二次提取网盘链接。仅适用于服务端已渲染结果的站点。",
    configMode: "html",
  },

  async search({ keyword, config, signal }) {
    const url = interpolateString(resolveEnvRefs(config.url), {
      keyword,
      kw: keyword,
    });
    const headers = resolveEnvRefs(
      parseJsonObject(config.headers),
    ) as Record<string, string>;
    const html = await fetchHtml(url, headers, signal);
    const $ = cheerio.load(html);

    const itemSelector = config.html_item || "";
    if (!itemSelector) return [];

    const titleSelector = config.html_title || "";
    const typeSelector = config.html_type || "";
    const url2Selector = config.html_url2 || "";
    const count = Math.max(1, Number(config.count) || 10);
    const elements = $(itemSelector).toArray().slice(0, count);

    const results = await Promise.all(
      elements.map(async (element): Promise<RawSearchResult | null> => {
        const node = $(element);
        const title = titleSelector
          ? node.find(titleSelector).first().text().trim()
          : "";
        let panUrl = "";

        if (config.html_url === 1 && typeSelector) {
          const detailUrl = node.find(typeSelector).first().attr("href") || "";
          if (detailUrl) {
            try {
              const absoluteUrl = detailUrl.startsWith("http")
                ? detailUrl
                : new URL(detailUrl, url).href;
              const detailHtml = await Promise.race([
                fetchHtml(absoluteUrl, headers, signal),
                new Promise<string>((_, reject) =>
                  setTimeout(() => reject(new Error("Timeout")), 5000),
                ),
              ]);
              panUrl = extractPanUrl(detailHtml);
            } catch {
              // 详情页失败时降级到列表页提取
            }
          }
        }

        if (!panUrl && url2Selector) {
          const link = node.find(url2Selector).first();
          panUrl = link.attr("href") || "";
          if (!panUrl) {
            panUrl = extractPanUrl(link.text()) || extractPanUrl(node.html() || "");
          }
        }

        if (!panUrl) panUrl = extractPanUrl(node.html() || "");

        if (title && panUrl) return { title, url: panUrl };
        return null;
      }),
    );

    return results.filter((item): item is RawSearchResult => Boolean(item));
  },
};
