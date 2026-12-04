import { beforeEach, describe, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({
  db: {
    searchCallLog: {
      create: vi.fn(),
      deleteMany: vi.fn(),
    },
  },
}));

vi.mock("#server/lib/prisma", () => ({ prisma: db }));

import { buildLineMetrics, type SearchCallSample } from "./searchMetrics";

beforeEach(() => {
  db.searchCallLog.create.mockReset();
  db.searchCallLog.deleteMany.mockReset();
  db.searchCallLog.create.mockResolvedValue({});
  db.searchCallLog.deleteMany.mockResolvedValue({ count: 0 });
});

const HOUR_MS = 3600_000;
const now = new Date("2026-12-04T12:30:00Z").getTime();
const at = (hoursAgo: number) => new Date(now - hoursAgo * HOUR_MS);

const sample = (
  apiId: string,
  hoursAgo: number,
  success: boolean,
  durationMs = 100,
  resultCount = 10,
  error = "",
): SearchCallSample => ({
  apiId,
  success,
  durationMs,
  resultCount,
  error,
  createdAt: at(hoursAgo),
});

describe("线路统计汇总", () => {
  const lines = [
    { id: "a", name: "线路A", type: "api", status: 1 },
    { id: "b", name: "线路B", type: "pansou", status: 1 },
    { id: "c", name: "线路C", type: "html", status: 0 },
  ];

  it("计算成功率、平均延迟与平均结果数", () => {
    const metrics = buildLineMetrics(
      [
        sample("a", 1, true, 100, 8),
        sample("a", 2, true, 300, 12),
        sample("a", 3, false, 500, 0, "连接超时"),
      ],
      lines,
      { rangeHours: 24, now },
    );

    const lineA = metrics.find((line) => line.id === "a")!;
    expect(lineA.total).toBe(3);
    expect(lineA.success).toBe(2);
    expect(lineA.failed).toBe(1);
    expect(lineA.successRate).toBeCloseTo(66.7, 1);
    expect(lineA.avgDurationMs).toBe(300);
    expect(lineA.avgResultCount).toBeCloseTo(6.7, 1);
  });

  it("把调用分配到对应小时桶，失败桶单独计数", () => {
    const metrics = buildLineMetrics(
      [sample("a", 1, true), sample("a", 1, false, 200, 0, "502")],
      lines,
      { rangeHours: 24, now },
    );

    const lineA = metrics.find((line) => line.id === "a")!;
    expect(lineA.buckets).toHaveLength(24);
    const used = lineA.buckets.filter((bucket) => bucket.total > 0);
    expect(used).toHaveLength(1);
    expect(used[0]!.total).toBe(2);
    expect(used[0]!.success).toBe(1);
  });

  it("保留最近一次失败的错误信息", () => {
    const metrics = buildLineMetrics(
      [
        sample("a", 5, false, 100, 0, "旧错误"),
        sample("a", 1, false, 100, 0, "新错误"),
      ],
      lines,
      { rangeHours: 24, now },
    );

    expect(metrics.find((line) => line.id === "a")!.lastError?.message).toBe(
      "新错误",
    );
  });

  it("无调用的线路排在最后，成功率越低越靠前", () => {
    const metrics = buildLineMetrics(
      [
        sample("a", 1, true),
        sample("b", 1, false, 100, 0, "失败"),
      ],
      lines,
      { rangeHours: 24, now },
    );

    expect(metrics.map((line) => line.id)).toEqual(["b", "a", "c"]);
    expect(metrics[2]!.successRate).toBeNull();
    expect(metrics[2]!.buckets.every((bucket) => bucket.total === 0)).toBe(
      true,
    );
  });
});
