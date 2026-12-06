import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  record: null as any,
  updates: [] as any[],
}));

vi.mock("#server/lib/prisma", () => ({
  prisma: {
    agentToken: {
      findUnique: async () => h.record,
      update: async (args: any) => {
        h.updates.push(args);
        return {};
      },
    },
  },
}));

vi.mock("h3", () => ({
  getHeader: (event: any, name: string) =>
    event?.headers?.[name.toLowerCase()] ?? null,
}));

const { generateAgentToken } = await import("./token");
const { authenticateAgent, requireScope } = await import("./auth");

const buildRecord = (generated: ReturnType<typeof generateAgentToken>, over: any = {}) => ({
  id: "tok_1",
  name: "运维助手",
  tokenHash: generated.tokenHash,
  tokenSalt: generated.tokenSalt,
  scopes: ["status:read"],
  expiresAt: null,
  revokedAt: null,
  lastUsedAt: null,
  ...over,
});

const eventWith = (authorization?: string) => ({
  headers: authorization ? { authorization } : {},
});

beforeEach(() => {
  h.record = null;
  h.updates = [];
});

describe("Agent 鉴权", () => {
  it("缺少令牌返回 401", async () => {
    await expect(authenticateAgent(eventWith())).rejects.toMatchObject({
      statusCode: 401,
      code: "unauthorized",
    });
  });

  it("格式合法但查无记录返回 401", async () => {
    const generated = generateAgentToken();
    h.record = null;

    await expect(
      authenticateAgent(eventWith(`Bearer ${generated.plaintext}`)),
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it("哈希不匹配返回 401", async () => {
    const generated = generateAgentToken();
    h.record = buildRecord(generateAgentToken());

    await expect(
      authenticateAgent(eventWith(`Bearer ${generated.plaintext}`)),
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it("有效令牌返回身份并刷新 lastUsedAt", async () => {
    const generated = generateAgentToken();
    h.record = buildRecord(generated);

    const identity = await authenticateAgent(
      eventWith(`Bearer ${generated.plaintext}`),
    );

    expect(identity).toMatchObject({
      id: "tok_1",
      name: "运维助手",
      scopes: ["status:read"],
    });
    // 首次使用异步写库，不阻塞响应
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.updates).toHaveLength(1);
  });

  it("已吊销返回 403", async () => {
    const generated = generateAgentToken();
    h.record = buildRecord(generated, { revokedAt: new Date() });

    await expect(
      authenticateAgent(eventWith(`Bearer ${generated.plaintext}`)),
    ).rejects.toMatchObject({ statusCode: 403, code: "token_revoked" });
  });

  it("已过期返回 403", async () => {
    const generated = generateAgentToken();
    h.record = buildRecord(generated, {
      expiresAt: new Date(Date.now() - 1000),
    });

    await expect(
      authenticateAgent(eventWith(`Bearer ${generated.plaintext}`)),
    ).rejects.toMatchObject({ statusCode: 403, code: "token_expired" });
  });

  it("空作用域视为无权限", async () => {
    const generated = generateAgentToken();
    h.record = buildRecord(generated, { scopes: [] });

    await expect(
      authenticateAgent(eventWith(`Bearer ${generated.plaintext}`)),
    ).rejects.toMatchObject({ statusCode: 403, code: "forbidden" });
  });

  it("作用域检查按精确值匹配", () => {
    const agent = { scopes: ["status:read"] } as any;

    expect(() => requireScope(agent, "status:read")).not.toThrow();
    expect(() => requireScope(agent, "search:write")).toThrowError(
      /缺少作用域/,
    );
  });
});
