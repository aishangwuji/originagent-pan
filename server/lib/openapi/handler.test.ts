import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  identity: {
    keyId: "key_1",
    keyName: "tenant",
    tenantId: "tenant_1",
    tenantName: "示例",
    scopes: ["search:read"],
    dailyQuota: 10,
    rateLimit: 60,
    expiresAt: null,
    lastUsedAt: null,
  },
  rateAllowed: true,
  quotaAllowed: true,
  authError: null as Error | null,
}));

vi.mock("h3", () => ({
  defineEventHandler: (fn: any) => fn,
  getRequestURL: () => new URL("https://example.com/api/open/v1/search"),
  setHeader: vi.fn(),
  setResponseStatus: vi.fn(),
}));

vi.mock("./auth", () => ({
  authenticateOpenApiKey: async () => {
    if (h.authError) throw h.authError;
    return h.identity;
  },
  requireOpenApiScope: (identity: { scopes: string[] }, scope: string) => {
    const family = scope.slice(0, scope.indexOf(":") + 1) + "*";
    if (
      !identity.scopes.some(
        (item) => item === "*" || item === family || item === scope,
      )
    ) {
      const error = new Error(`缺少作用域：${scope}`) as Error & {
        statusCode: number;
      };
      error.statusCode = 403;
      throw error;
    }
  },
}));

vi.mock("./rate-limit", () => ({
  consumeRateLimit: async () => ({
    allowed: h.rateAllowed,
    count: 1,
    limit: 60,
    retryAfter: 30,
  }),
}));

vi.mock("#server/lib/daily-quota", () => ({
  consumeDailyQuota: async () => ({
    allowed: h.quotaAllowed,
    count: 1,
    limit: 10,
  }),
}));

vi.mock("./usage", () => ({
  recordOpenApiCall: vi.fn(),
}));

vi.mock("#server/lib/client-ip", () => ({
  getClientIp: () => "203.0.113.7",
}));

const { defineOpenApiHandler } = await import("./handler");

const fakeEvent = () =>
  ({ method: "POST", context: {} }) as any;

beforeEach(() => {
  h.rateAllowed = true;
  h.quotaAllowed = true;
  h.authError = null;
  h.identity.scopes = ["search:read"];
});

describe("defineOpenApiHandler", () => {
  it("成功时返回统一信封并透传 data", async () => {
    const handler = defineOpenApiHandler(
      { action: "search", scope: "search:read" },
      async () => ({ items: [1, 2] }),
    );

    const res: any = await handler(fakeEvent());

    expect(res.success).toBe(true);
    expect(res.data.items).toEqual([1, 2]);
    expect(res.meta.action).toBe("search");
  });

  it("作用域不足返回 403 forbidden", async () => {
    h.identity.scopes = ["meta:read"];
    const handler = defineOpenApiHandler(
      { action: "search", scope: "search:read" },
      async () => ({}),
    );

    const res: any = await handler(fakeEvent());

    expect(res.success).toBe(false);
    expect(res.error.code).toBe("forbidden");
  });

  it("限速拒绝返回 429 rate_limited", async () => {
    h.rateAllowed = false;
    const handler = defineOpenApiHandler(
      { action: "search", scope: "search:read" },
      async () => ({}),
    );

    const res: any = await handler(fakeEvent());

    expect(res.success).toBe(false);
    expect(res.error.code).toBe("rate_limited");
  });

  it("每日配额用完返回 429 quota_exceeded", async () => {
    h.quotaAllowed = false;
    const handler = defineOpenApiHandler(
      { action: "search", scope: "search:read" },
      async () => ({}),
    );

    const res: any = await handler(fakeEvent());

    expect(res.success).toBe(false);
    expect(res.error.code).toBe("quota_exceeded");
  });

  it("鉴权异常被收敛成信封", async () => {
    const { OpenApiError } = await import("./errors");
    h.authError = new OpenApiError(401, "unauthorized", "API Token 无效");
    const handler = defineOpenApiHandler(
      { action: "search", scope: "search:read" },
      async () => ({}),
    );

    const res: any = await handler(fakeEvent());

    expect(res.success).toBe(false);
    expect(res.error).toEqual({ code: "unauthorized", message: "API Token 无效" });
  });
});
