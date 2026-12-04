import axios from "axios";
import https from "https";
import { getStorageType } from "#shared/utils";
import type { PanFilter } from "#shared/utils";
import { getConfigValues } from "#server/lib/configCache";

/** 第三方链接检测的归一化状态 */
export type LinkCheckState = "valid" | "invalid" | "unknown";

export interface LinkCheckOutcome {
  /** 是否至少有一批检测成功；服务未配置时返回 null */
  available: boolean;
  statuses: Map<string, LinkCheckState>;
}

/** 本地网盘类型 → 检测接口的 disk_type */
const DISK_TYPE_MAP: Partial<Record<PanFilter, string>> = {
  quark: "quark",
  baidu: "baidu",
  xunlei: "xunlei",
  uc: "uc",
  ali: "aliyun",
  "189": "tianyi",
  "139": "mobile",
  "123": "123",
  "115": "115",
};

const CHECK_PATH = "/api/check/links";
const BATCH_SIZE = 10;
const MAX_ATTEMPTS = 4;
const REQUEST_TIMEOUT_MS = 20_000;

interface CheckResultItem {
  url?: string;
  normalized_url?: string;
  state?: string;
}

const normalizeUrl = (url: string): string =>
  String(url || "")
    .trim()
    .replace(/\/+$/, "");

const mapState = (state?: string): LinkCheckState => {
  if (state === "ok") return "valid";
  if (state === "bad" || state === "locked") return "invalid";
  return "unknown";
};

/** 检测服务地址配置在数据库，公开仓库不写真实地址 */
const getServers = async (): Promise<string[]> => {
  const cfg = await getConfigValues(["link_check_servers"]);
  return (cfg.link_check_servers || "")
    .split("\n")
    .map((server) => server.trim().replace(/\/+$/, ""))
    .filter(Boolean);
};

const requestBatch = async (
  server: string,
  items: { disk_type: string; url: string }[],
): Promise<CheckResultItem[] | null> => {
  try {
    const res = await axios.post(
      `${server}${CHECK_PATH}`,
      { items },
      {
        httpsAgent: new https.Agent({ rejectUnauthorized: false }),
        headers: { "Content-Type": "application/json" },
        timeout: REQUEST_TIMEOUT_MS,
      },
    );
    return Array.isArray(res.data?.results) ? res.data.results : null;
  } catch {
    return null;
  }
};

/**
 * 调用第三方链接检测 API（PanSou 兼容实现）。
 * 该服务可能有多套后端并存，偶发 404/5xx，因此逐批重试；
 * 只有明确返回 ok 的链接才会被调用方视为有效。
 */
export const checkLinksViaApi = async (
  links: string[],
): Promise<LinkCheckOutcome | null> => {
  const servers = await getServers();
  if (servers.length === 0) return null;

  const unique = [
    ...new Set(links.map((link) => String(link || "").trim()).filter(Boolean)),
  ];
  const statuses = new Map<string, LinkCheckState>();
  let available = false;

  for (let i = 0; i < unique.length; i += BATCH_SIZE) {
    const batch = unique.slice(i, i + BATCH_SIZE);

    // 无法映射到检测接口支持的类型，直接标记未知，不发给服务
    const items: { disk_type: string; url: string }[] = [];
    for (const url of batch) {
      const diskType = DISK_TYPE_MAP[getStorageType(url)];
      if (!diskType) {
        statuses.set(url, "unknown");
        continue;
      }
      items.push({ disk_type: diskType, url });
    }
    if (items.length === 0) continue;

    let results: CheckResultItem[] | null = null;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const server = servers[(i + attempt) % servers.length]!;
      results = await requestBatch(server, items);
      if (results) break;
    }

    if (!results) continue;
    available = true;

    const byUrl = new Map<string, string>();
    for (const result of results) {
      const key = normalizeUrl(result.url || result.normalized_url || "");
      if (key) byUrl.set(key, result.state || "");
    }
    for (const item of items) {
      statuses.set(
        item.url,
        mapState(byUrl.get(normalizeUrl(item.url))),
      );
    }
  }

  return { available, statuses };
};
