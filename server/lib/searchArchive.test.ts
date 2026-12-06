import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { db, checkMock } = vi.hoisted(() => ({
  db: {
    searchArchive: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      upsert: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
  },
  checkMock: vi.fn(),
}));

vi.mock("#server/lib/prisma", () => ({ prisma: db }));
vi.mock("#server/lib/pan-check", () => ({ checkLinkStatuses: checkMock }));

import {
  archiveSearchResults,
  extractShareKey,
  getArchivedResults,
  normalizeKeyword,
  resultKey,
  revalidateArchivedLinks,
} from "./searchArchive";

beforeEach(() => {
  for (const mock of Object.values(db.searchArchive)) mock.mockReset();
  db.searchArchive.findMany.mockResolvedValue([]);
  db.searchArchive.findUnique.mockResolvedValue(null);
  db.searchArchive.create.mockResolvedValue({});
  db.searchArchive.update.mockResolvedValue({});
  db.searchArchive.upsert.mockResolvedValue({});
  db.searchArchive.updateMany.mockResolvedValue({ count: 0 });
  db.searchArchive.deleteMany.mockResolvedValue({ count: 0 });
  checkMock.mockReset();
  checkMock.mockImplementation(async (links: string[]) => ({
    available: true,
    statuses: new Map(links.map((link) => [link, "valid"])),
  }));
});

describe("归档键与去重", () => {
  it("关键词去空白、统一大小写", () => {
    expect(normalizeKeyword("  Hello   World  ")).toBe("hello world");
    expect(normalizeKeyword("你的名字")).toBe("你的名字");
    expect(normalizeKeyword("")).toBe("");
  });

  it("识别常见网盘的分享 ID", () => {
    expect(extractShareKey("https://pan.quark.cn/s/467be7f90b29")).toBe(
      "quark:467be7f90b29",
    );
    expect(
      extractShareKey("https://pan.baidu.com/s/1GoRRMQvKk2mf1aMGAJy7gQ?pwd=6666"),
    ).toBe("baidu:1GoRRMQvKk2mf1aMGAJy7gQ");
    expect(extractShareKey("https://www.alipan.com/s/dVri4y66kfn")).toBe(
      "ali:dVri4y66kfn",
    );
    expect(extractShareKey("https://pan.xunlei.com/s/abc_123")).toBe(
      "xunlei:abc_123",
    );
  });

  it("识别磁力链接", () => {
    expect(
      extractShareKey("magnet:?xt=urn:btih:ABCDEF123456&dn=test"),
    ).toBe("magnet:abcdef123456");
  });

  it("未知地址回退到规范化 URL，忽略无关参数", () => {
    const a = resultKey("https://example.com/path/?utm_source=a#x");
    const b = resultKey("https://example.com/path?utm_source=b");
    expect(a).toBe(b);
    expect(extractShareKey("https://example.com/s/abc")).toBe("");
  });

  it("同一网盘分享在不同线路下得到相同去重键", () => {
    const fromLineA = resultKey(
      "https://pan.quark.cn/s/467be7f90b29?entry=search",
    );
    const fromLineB = resultKey("https://pan.quark.cn/s/467be7f90b29");
    expect(fromLineA).toBe(fromLineB);
  });
});

describe("写入归档", () => {
  it("同一分享只写一次，归档不按关键词截断", async () => {
    await archiveSearchResults("你的名字", [
      {
        title: "A",
        url: "https://pan.quark.cn/s/same",
        source: "PanSou",
        type: "quark",
      },
      {
        title: "A 副本",
        url: "https://pan.quark.cn/s/same?from=line2",
        source: "全网搜",
        type: "quark",
      },
      {
        title: "B",
        url: "https://pan.baidu.com/s/other?pwd=1234",
        source: "全网搜",
        type: "baidu",
      },
    ]);

    expect(db.searchArchive.create).toHaveBeenCalledTimes(2);
    const first = db.searchArchive.create.mock.calls[0]![0];
    expect(first.data.keywords).toEqual(["你的名字"]);
    expect(first.data.panType).toBe("quark");
    expect(db.searchArchive.deleteMany).not.toHaveBeenCalled();
  });

  it("同一分享换关键词命中时只追加关键词，不新增一行", async () => {
    db.searchArchive.findUnique.mockResolvedValue({
      id: "row1",
      keywords: ["旧词"],
    });

    await archiveSearchResults("新词", [
      { title: "A", url: "https://pan.quark.cn/s/same", source: "s" },
    ]);

    expect(db.searchArchive.create).not.toHaveBeenCalled();
    const data = db.searchArchive.update.mock.calls[0]![0].data;
    expect(data.keywords).toEqual(["旧词", "新词"]);
  });

  it("同一分享重复命中同一关键词时关键词不重复", async () => {
    db.searchArchive.findUnique.mockResolvedValue({
      id: "row1",
      keywords: ["新词"],
    });

    await archiveSearchResults("新词", [
      { title: "A", url: "https://pan.quark.cn/s/same", source: "s" },
    ]);

    const data = db.searchArchive.update.mock.calls[0]![0].data;
    expect(data.keywords).toEqual(["新词"]);
  });

  it("归档失败只降级记录，不影响调用方", async () => {
    db.searchArchive.create.mockRejectedValue(new Error("db down"));
    await expect(
      archiveSearchResults("x", [
        { title: "A", url: "https://pan.quark.cn/s/a", source: "s" },
      ]),
    ).resolves.toBeUndefined();
  });

  it("空关键词或空结果直接跳过", async () => {
    await archiveSearchResults("", []);
    expect(db.searchArchive.create).not.toHaveBeenCalled();
  });
});

describe("落库前有效性检测", () => {
  it("只写明确有效的链接，磁力与未知站点不参与检测", async () => {
    checkMock.mockResolvedValue({
      available: true,
      statuses: new Map([
        ["https://pan.quark.cn/s/good", "valid"],
        ["https://pan.quark.cn/s/bad", "invalid"],
      ]),
    });

    await archiveSearchResults("k", [
      {
        title: "有效",
        url: "https://pan.quark.cn/s/good",
        source: "s",
        type: "quark",
      },
      {
        title: "失效",
        url: "https://pan.quark.cn/s/bad",
        source: "s",
        type: "quark",
      },
      {
        title: "磁力",
        url: "magnet:?xt=urn:btih:abcdef123456",
        source: "s",
        type: "magnet",
      },
      {
        title: "未知站点",
        url: "https://example.com/download/1",
        source: "s",
        type: "other",
      },
    ]);

    expect(checkMock).toHaveBeenCalledTimes(1);
    expect(checkMock.mock.calls[0]![0]).toEqual([
      "https://pan.quark.cn/s/good",
      "https://pan.quark.cn/s/bad",
    ]);
    expect(db.searchArchive.create).toHaveBeenCalledTimes(1);
    expect(db.searchArchive.create.mock.calls[0]![0].data.title).toBe("有效");
  });

  it("检测服务不可用时不落库", async () => {
    checkMock.mockResolvedValue({ available: false, statuses: new Map() });

    await archiveSearchResults("k", [
      {
        title: "A",
        url: "https://pan.quark.cn/s/a",
        source: "s",
        type: "quark",
      },
    ]);

    expect(db.searchArchive.create).not.toHaveBeenCalled();
  });

  it("其他关键词下已验证过的分享直接复用，不重复检测", async () => {
    const knownHash = createHash("sha1").update("quark:known").digest("hex");
    db.searchArchive.findMany.mockResolvedValueOnce([
      { urlHash: knownHash },
    ]);

    await archiveSearchResults("k", [
      {
        title: "已知有效",
        url: "https://pan.quark.cn/s/known",
        source: "s",
        type: "quark",
      },
      {
        title: "待检测",
        url: "https://pan.quark.cn/s/new",
        source: "s",
        type: "quark",
      },
    ]);

    expect(checkMock.mock.calls[0]![0]).toEqual([
      "https://pan.quark.cn/s/new",
    ]);
    expect(db.searchArchive.create).toHaveBeenCalledTimes(2);
  });
});

describe("读取归档", () => {
  it("按关键词读取有效记录并限制条数", async () => {
    db.searchArchive.findMany.mockResolvedValueOnce([]);
    await getArchivedResults("abc", 999);

    const call = db.searchArchive.findMany.mock.calls[0]![0];
    expect(call.take).toBe(200);
    expect(call.where.keywords).toEqual({ has: "abc" });
    expect(call.where.status).toBe(1);
    expect(call.where.invalidNum).toBe(0);
  });

  it("按来源形态过滤可信窗口，直链型放宽、换链型收紧", async () => {
    db.searchArchive.findMany.mockResolvedValueOnce([]);
    await getArchivedResults("abc");

    const call = db.searchArchive.findMany.mock.calls[0]![0];
    const branches = call.where.OR as Array<Record<string, unknown>>;
    expect(branches).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sourceKind: "direct" }),
        expect.objectContaining({ sourceKind: { in: ["resolve", "unknown"] } }),
        expect.objectContaining({ lastCheckedAt: null }),
      ]),
    );
  });
});

describe("滚动复检归档", () => {
  const row = (id: string, url: string) => ({ id, url });

  it("检测服务不可用时整轮跳过，不误判链接", async () => {
    db.searchArchive.findMany.mockResolvedValueOnce([
      row("a", "https://pan.quark.cn/s/a"),
    ]);
    checkMock.mockResolvedValue({ available: false, statuses: new Map() });

    const summary = await revalidateArchivedLinks();

    expect(summary.skipped).toBe(true);
    expect(db.searchArchive.updateMany).not.toHaveBeenCalled();
  });

  it("有效链接刷新核验时间并清零失败次数", async () => {
    db.searchArchive.findMany.mockResolvedValueOnce([
      row("a", "https://pan.quark.cn/s/a"),
    ]);
    checkMock.mockResolvedValue({
      available: true,
      statuses: new Map([["https://pan.quark.cn/s/a", "valid"]]),
    });

    const summary = await revalidateArchivedLinks();

    expect(summary).toMatchObject({ checked: 1, valid: 1, invalid: 0 });
    expect(db.searchArchive.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ["a"] } },
        data: expect.objectContaining({ invalidNum: 0, status: 1 }),
      }),
    );
  });

  it("失效链接累加失败次数，达到阈值后降级", async () => {
    db.searchArchive.findMany.mockResolvedValueOnce([
      row("a", "https://pan.quark.cn/s/a"),
    ]);
    checkMock.mockResolvedValue({
      available: true,
      statuses: new Map([["https://pan.quark.cn/s/a", "invalid"]]),
    });

    const summary = await revalidateArchivedLinks();

    expect(summary).toMatchObject({ checked: 1, invalid: 1 });
    expect(db.searchArchive.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ invalidNum: { increment: 1 } }),
      }),
    );
    expect(db.searchArchive.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ["a"] }, invalidNum: { gte: 3 } },
        data: { status: 0 },
      }),
    );
  });

  it("结论未知时只推迟下次复检，不累加失败次数", async () => {
    db.searchArchive.findMany.mockResolvedValueOnce([
      row("a", "https://pan.quark.cn/s/a"),
    ]);
    checkMock.mockResolvedValue({
      available: true,
      statuses: new Map([["https://pan.quark.cn/s/a", "pending"]]),
    });

    const summary = await revalidateArchivedLinks();

    expect(summary).toMatchObject({ checked: 1, unknown: 1 });
    expect(db.searchArchive.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ["a"] } },
        data: expect.not.objectContaining({ invalidNum: expect.anything() }),
      }),
    );
  });
});
