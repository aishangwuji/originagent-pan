import { describe, expect, it } from "vitest";
import {
  DEFAULT_LINE_ALERT_SETTINGS,
  evaluateLineAlerts,
  formatLineAlert,
  type LineAlertStats,
} from "./lineAlert";

const NOW = new Date("2026-12-08T12:00:00Z").getTime();

const settings = { ...DEFAULT_LINE_ALERT_SETTINGS, now: NOW };

const line = (id: string, status = 1) => ({ id, name: `线路 ${id}`, status });

const stats = (
  apiId: string,
  overrides: Partial<LineAlertStats> = {},
): LineAlertStats => ({
  apiId,
  total: 10,
  failed: 0,
  consecutiveFailures: 0,
  lastFailureAt: null,
  lastError: "",
  ...overrides,
});

describe("evaluateLineAlerts", () => {
  it("样本不足时不告警", () => {
    const item = stats("a", {
      total: 3,
      failed: 3,
      consecutiveFailures: 3,
      lastFailureAt: NOW - 60_000,
    });

    expect(evaluateLineAlerts([line("a")], [item], settings)).toEqual([]);
  });

  it("成功率低于阈值时告警并给出最近错误", () => {
    const item = stats("a", {
      total: 5,
      failed: 4,
      consecutiveFailures: 4,
      lastFailureAt: NOW - 60_000,
      lastError: "HTTP 502",
    });

    const [alert] = evaluateLineAlerts([line("a")], [item], settings);

    expect(alert).toMatchObject({
      apiId: "a",
      total: 5,
      failed: 4,
      successRate: 20,
      consecutiveFailures: 4,
      lastError: "HTTP 502",
    });
  });

  it("尾部连续失败达到阈值时即使总成功率正常也告警", () => {
    const item = stats("a", {
      total: 100,
      failed: 5,
      consecutiveFailures: 5,
      lastFailureAt: NOW - 60_000,
    });

    const [alert] = evaluateLineAlerts([line("a")], [item], {
      ...settings,
      minSuccessRate: 0,
    });

    expect(alert?.consecutiveFailures).toBe(5);
  });

  it("连续失败已经停息（超过新鲜度窗口）时不再告警", () => {
    const item = stats("a", {
      total: 100,
      failed: 5,
      consecutiveFailures: 5,
      lastFailureAt: NOW - 25 * 60_000,
    });

    expect(
      evaluateLineAlerts([line("a")], [item], {
        ...settings,
        minSuccessRate: 0,
      }),
    ).toEqual([]);
  });

  it("忽略停用线路与没有样本的线路", () => {
    const alerts = evaluateLineAlerts(
      [line("a"), line("b", 0)],
      [
        stats("a", { total: 0 }),
        stats("b", { total: 10, failed: 10, consecutiveFailures: 10 }),
      ],
      settings,
    );

    expect(alerts).toEqual([]);
  });

  it("告警正文包含线路与成功率", () => {
    const text = formatLineAlert({
      apiId: "a",
      name: "线路 A",
      total: 10,
      failed: 6,
      successRate: 40,
      consecutiveFailures: 6,
      lastError: "HTTP 502",
    });

    expect(text).toContain("线路 A");
    expect(text).toContain("40%");
    expect(text).toContain("HTTP 502");
  });
});
