import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  agent: null as any,
  authError: null as any,
  audits: [] as any[],
  headers: {} as Record<string, string | number>,
  status: 200,
  rateError: null as any,
}));

vi.mock("h3", () => ({
  defineEventHandler: (fn: any) => fn,
  getRequestURL: () => new URL("https://example.com/api/ops/test"),
  getRouterParam: (_event: any, key: string) =>
    key === "id" ? "target-1" : undefined,
  setHeader: (_event: any, name: string, value: string | number) => {
    h.headers[name] = value;
  },
  setResponseStatus: (_event: any, code: number) => {
    h.status = code;
  },
}));

vi.mock("./auth", () => ({
  authenticateAgent: async () => {
    if (h.authError) throw h.authError;
    return h.agent;
  },
  requireScope: (agent: any, scope: string) => {
    if (!agent.scopes.includes(scope)) {
      const err: any = new Error(`缺少作用域：${scope}`);
      err.statusCode = 403;
      err.code = "forbidden";
      throw err;
    }
  },
}));

vi.mock("./audit", () => ({
  recordAudit: async (entry: any) => {
    h.audits.push(entry);
  },
  clientIpOf: () => "1.2.3.4",
  readTaskGoal: () => "巡检",
}));

vi.mock("./rate-limit", () => ({
  enforceRateLimit: async () => {
    if (h.rateError) throw h.rateError;
  },
}));

const { defineOpsHandler, setAuditDraft } = await import("./handler");
const { OpsError } = await import("./errors");

const fakeEvent = () => ({ method: "POST", context: {} as any });

beforeEach(() => {
  h.agent = { id: "tok_1", name: "助手", scopes: ["status:read"] };
  h.authError = null;
  h.audits = [];
  h.headers = {};
  h.status = 200;
  h.rateError = null;
});

describe("defineOpsHandler", () => {
  it("成功调用返回统一信封并写审计", async () => {
    const handler = defineOpsHandler(
      { scope: "status:read", action: "test.read" },
      async (event) => {
        setAuditDraft(event as any, { targetType: "demo", after: { ok: true } });
        return { value: 1 };
      },
    );

    const result: any = await handler(fakeEvent() as any);

    expect(result).toEqual({ success: true, data: { value: 1 } });
    expect(h.audits).toHaveLength(1);
    expect(h.audits[0]).toMatchObject({
      tokenId: "tok_1",
      action: "test.read",
      statusCode: 200,
      targetType: "demo",
      targetId: "target-1",
      taskGoal: "巡检",
    });
  });

  it("业务错误转成 400 信封，并保留错误信息", async () => {
    const handler = defineOpsHandler(
      { scope: "status:read", action: "test.write" },
      async () => {
        throw new OpsError(400, "invalid_input", "参数不对");
      },
    );

    const result: any = await handler(fakeEvent() as any);

    expect(result.success).toBe(false);
    expect(result.error).toEqual({
      code: "invalid_input",
      message: "参数不对",
    });
    expect(h.status).toBe(400);
    expect(h.audits[0].statusCode).toBe(400);
    expect(h.audits[0].error).toBe("参数不对");
  });

  it("鉴权失败时不写审计（无法归属令牌）", async () => {
    h.authError = new OpsError(401, "unauthorized", "缺少令牌");

    const handler = defineOpsHandler(
      { scope: "status:read", action: "test.auth" },
      async () => ({ ok: true }),
    );

    const result: any = await handler(fakeEvent() as any);

    expect(result.success).toBe(false);
    expect(h.status).toBe(401);
    expect(h.audits).toHaveLength(0);
  });

  it("已识别但失效的令牌仍写审计", async () => {
    h.authError = new OpsError(403, "token_revoked", "令牌已被吊销");
    const event: any = fakeEvent();
    event.context.agent = {
      id: "tok_1",
      name: "助手",
      scopes: ["status:read"],
    };

    const handler = defineOpsHandler(
      { scope: "status:read", action: "test.revoked" },
      async () => ({ ok: true }),
    );

    const result: any = await handler(event);

    expect(result.success).toBe(false);
    expect(h.status).toBe(403);
    expect(h.audits).toHaveLength(1);
    expect(h.audits[0]).toMatchObject({
      tokenId: "tok_1",
      statusCode: 403,
      error: "令牌已被吊销",
    });
  });

  it("越权调用写 403 审计", async () => {
    h.agent = { id: "tok_1", name: "助手", scopes: [] };

    const handler = defineOpsHandler(
      { scope: "search:write", action: "test.scope" },
      async () => ({ ok: true }),
    );

    const result: any = await handler(fakeEvent() as any);

    expect(result.success).toBe(false);
    expect(h.status).toBe(403);
    expect(h.audits).toHaveLength(1);
    expect(h.audits[0].statusCode).toBe(403);
  });

  it("限流时返回 429 并写 Retry-After", async () => {
    h.rateError = new OpsError(429, "rate_limited", "太快了", 17);

    const handler = defineOpsHandler(
      { scope: "status:read", action: "test.limit" },
      async () => ({ ok: true }),
    );

    const result: any = await handler(fakeEvent() as any);

    expect(result.success).toBe(false);
    expect(h.status).toBe(429);
    expect(h.headers["Retry-After"]).toBe(17);
    // 被限流的请求不写审计，避免把限流变成审计写放大
    expect(h.audits).toHaveLength(0);
  });

  it("未识别的异常收敛为 500，不泄漏内部信息", async () => {
    const handler = defineOpsHandler(
      { scope: "status:read", action: "test.crash" },
      async () => {
        throw new Error("database password leaked");
      },
    );

    const result: any = await handler(fakeEvent() as any);

    expect(result.error.code).toBe("internal_error");
    expect(result.error.message).not.toContain("password");
  });
});
