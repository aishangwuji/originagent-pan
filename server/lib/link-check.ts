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
/**
 * 单批传输失败（404/502/超时等）的重试次数。
 * 该服务入口按连接随机落到多个后端，实测只有约三成连接能命中正确路由，
 * 失败大多在数百毫秒内返回，因此多试几次成本不高。
 */
const MAX_ATTEMPTS = 10;
/** 返回 uncertainty 的链接再多问一轮，服务端通常有短期缓存，重问很快 */
const UNCERTAIN_ROUNDS = 1;
const RETRY_BACKOFF_MS = 150;
const REQUEST_TIMEOUT_MS = 15_000;
/** 整个检测过程的总时限，避免后台任务被不可用服务拖住 */
const TOTAL_TIME_BUDGET_MS = 150_000;

/** 检测服务偶发把请求分到错误后端，带浏览器标识可少触发部分网关拦截 */
const BROWSER_HEADERS = {
  Accept: "application/json, text/plain, */*",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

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

/** 从链接里取出提取码；检测接口支持单独传 password，带上可减少 locked 误判 */
const PASSWORD_PATTERN = /[?&#](?:pwd|password|passcode)=([^&#]+)/i;
const extractPassword = (url: string): string | undefined => {
  const matched = url.match(PASSWORD_PATTERN);
  if (!matched?.[1]) return undefined;
  try {
    return decodeURIComponent(matched[1]);
  } catch {
    return matched[1];
  }
};

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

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
  items: { disk_type: string; url: string; password?: string }[],
): Promise<{ results: CheckResultItem[] | null; error?: string }> => {
  try {
    const res = await axios.post(
      `${server}${CHECK_PATH}`,
      { items },
      {
        httpsAgent: new https.Agent({
          // 默认校验证书；自建检测服务使用自签名证书时需显式开启降级
          rejectUnauthorized: process.env.PANCHECK_INSECURE_TLS !== "1",
        }),
        headers: {
          "Content-Type": "application/json",
          ...BROWSER_HEADERS,
          Origin: server,
          Referer: `${server}/`,
        },
        timeout: REQUEST_TIMEOUT_MS,
      },
    );
    const results = Array.isArray(res.data?.results) ? res.data.results : null;
    return results
      ? { results }
      : { results: null, error: "响应缺少 results 字段" };
  } catch (err: unknown) {
    const axiosErr = err as {
      response?: { status?: number };
      code?: string;
      message?: string;
    };
    const status = axiosErr.response?.status;
    return {
      results: null,
      error: status ? `HTTP ${status}` : axiosErr.code || axiosErr.message || "请求失败",
    };
  }
};

/**
 * 对一批链接做一次检测，失败按退避重试。
 * 返回 null 表示这一批所有尝试都失败（服务不可用）。
 */
const fetchBatchStates = async (
  items: { disk_type: string; url: string; password?: string }[],
  servers: string[],
  attemptOffset: number,
  deadline: number,
): Promise<Map<string, string> | null> => {
  let lastError = "";
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    if (Date.now() > deadline) {
      lastError = "超出总时限";
      break;
    }
    const server = servers[(attemptOffset + attempt) % servers.length]!;
    const { results, error } = await requestBatch(server, items);
    if (results) {
      const byUrl = new Map<string, string>();
      for (const result of results) {
        const key = normalizeUrl(result.url || result.normalized_url || "");
        if (key) byUrl.set(key, result.state || "");
      }
      return byUrl;
    }
    lastError = error || "请求失败";
    if (attempt < MAX_ATTEMPTS - 1) {
      await sleep(RETRY_BACKOFF_MS * (attempt + 1));
    }
  }
  console.warn(
    `[链接检测] 批次重试耗尽（${items.length} 条）：${lastError}`,
  );
  return null;
};

/**
 * 调用第三方链接检测 API（PanSou 兼容实现）。
 * 该服务的入口存在多后端混布，同一连接随机落到错误路由（404/400），
 * 因此逐批重试；只有明确返回 ok 的链接才会被调用方视为有效。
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
  /** 类型可检测、但这一批传输失败的链接，下一轮继续问 */
  const retryLater: { disk_type: string; url: string; password?: string }[] = [];
  let available = false;
  const deadline = Date.now() + TOTAL_TIME_BUDGET_MS;

  const runRound = async (
    pending: { disk_type: string; url: string; password?: string }[],
    round: number,
  ): Promise<void> => {
    for (let i = 0; i < pending.length; i += BATCH_SIZE) {
      if (Date.now() > deadline) return;
      const batch = pending.slice(i, i + BATCH_SIZE);
      const byUrl = await fetchBatchStates(
        batch,
        servers,
        i + round * BATCH_SIZE,
        deadline,
      );
      if (!byUrl) continue;
      available = true;
      for (const item of batch) {
        const raw = byUrl.get(normalizeUrl(item.url));
        statuses.set(item.url, mapState(raw));
        // unsupported 是服务端明确表态，重问没有意义；只重问不确定/缺失的
        if (round < UNCERTAIN_ROUNDS && (raw === undefined || raw === "uncertain")) {
          retryLater.push(item);
        }
      }
    }
  };

  // 第一轮：按类型分流，无法映射类型的不发请求
  const firstRound: { disk_type: string; url: string; password?: string }[] = [];
  for (const url of unique) {
    const diskType = DISK_TYPE_MAP[getStorageType(url)];
    if (!diskType) {
      statuses.set(url, "unknown");
      continue;
    }
    const password = extractPassword(url);
    firstRound.push(password ? { disk_type: diskType, url, password } : { disk_type: diskType, url });
  }
  await runRound(firstRound, 0);

  // 对「类型支持但结果不确定/整批传输失败」的链接再问一轮
  const secondRound = retryLater.filter(
    (item) => statuses.get(item.url) !== "valid" && statuses.get(item.url) !== "invalid",
  );
  if (secondRound.length > 0) {
    await runRound(secondRound, 1);
  }

  return { available, statuses };
};
