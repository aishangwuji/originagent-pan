import { beforeEach, describe, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({
  db: {
    searchArchive: {
      findMany: vi.fn(),
      upsert: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
  },
}));

vi.mock("#server/lib/prisma", () => ({ prisma: db }));

import {
  archiveSearchResults,
  extractShareKey,
  getArchivedResults,
  isArchiveFresh,
  normalizeKeyword,
  resultKey,
} from "./searchArchive";

beforeEach(() => {
  db.searchArchive.findMany.mockReset();
  db.searchArchive.upsert.mockReset();
  db.searchArchive.updateMany.mockReset();
  db.searchArchive.deleteMany.mockReset();
  db.searchArchive.findMany.mockResolvedValue([]);
  db.searchArchive.upsert.mockResolvedValue({});
  db.searchArchive.updateMany.mockResolvedValue({ count: 0 });
  db.searchArchive.deleteMany.mockResolvedValue({ count: 0 });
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

describe("归档新鲜度", () => {
  const now = Date.now();

  it("时间窗内视为新鲜", () => {
    expect(isArchiveFresh([{ lastSeenAt: new Date(now - 60_000) }], now)).toBe(
      true,
    );
  });

  it("超时或空结果视为需要刷新", () => {
    expect(
      isArchiveFresh([{ lastSeenAt: new Date(now - 7 * 3600_000) }], now),
    ).toBe(false);
    expect(isArchiveFresh([], now)).toBe(false);
  });
});

describe("写入归档", () => {
  it("同一分享只写一次，并回填热度淘汰", async () => {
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

    expect(db.searchArchive.upsert).toHaveBeenCalledTimes(2);
    const first = db.searchArchive.upsert.mock.calls[0]![0];
    expect(first.where.keyword_urlHash.keyword).toBe("你的名字");
    expect(first.create.panType).toBe("quark");
    expect(db.searchArchive.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 60 }),
    );
  });

  it("归档失败只降级记录，不影响调用方", async () => {
    db.searchArchive.upsert.mockRejectedValue(new Error("db down"));
    await expect(
      archiveSearchResults("x", [
        { title: "A", url: "https://pan.quark.cn/s/a", source: "s" },
      ]),
    ).resolves.toBeUndefined();
  });

  it("空关键词或空结果直接跳过", async () => {
    await archiveSearchResults("", []);
    expect(db.searchArchive.upsert).not.toHaveBeenCalled();
  });
});

describe("读取归档", () => {
  it("按关键词读取有效记录并限制条数", async () => {
    db.searchArchive.findMany.mockResolvedValueOnce([]);
    await getArchivedResults("abc", 999);
    expect(db.searchArchive.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { keyword: "abc", status: 1 },
        take: 40,
      }),
    );
  });
});
