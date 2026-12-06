import { describe, expect, it, vi } from "vitest";

vi.mock("h3", () => ({
  readRawBody: async () => null,
}));

import {
  optionalBoolean,
  optionalString,
  parseBatchIds,
  parsePage,
  queryString,
  requiredEnum,
  requiredInt,
  requiredString,
} from "./validate";
import { OpsError } from "./errors";

const expect400 = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(OpsError);
    expect((err as OpsError).statusCode).toBe(400);
    return;
  }
  throw new Error("预期抛出 400");
};

describe("Agent 入参校验", () => {
  it("字符串校验：空、超长、控制字符都被拒绝", () => {
    expect(requiredString("  abc  ", "name")).toBe("abc");
    expect400(() => requiredString("   ", "name"));
    expect400(() => requiredString("a".repeat(201), "name"));
    expect400(() => requiredString("a\u0000b", "name"));
    expect400(() => requiredString(123, "name"));
  });

  it("可选字符串把空串视为缺省", () => {
    expect(optionalString("", "keyword")).toBeUndefined();
    expect(optionalString(null, "keyword")).toBeUndefined();
    expect(optionalString(" x ", "keyword", { max: 10 })).toBe("x");
  });

  it("枚举只接受白名单", () => {
    expect(requiredEnum("DONE", "status", ["PENDING", "DONE"])).toBe("DONE");
    expect400(() => requiredEnum("DONE", "status", ["PENDING"]));
  });

  it("整数校验拒绝字符串、小数、越界与空值", () => {
    expect(requiredInt(1, "status", { min: 0, max: 1 })).toBe(1);
    expect400(() => requiredInt("1", "status", { min: 0, max: 1 }));
    expect400(() => requiredInt(1.5, "status", { min: 0, max: 1 }));
    expect400(() => requiredInt(2, "status", { min: 0, max: 1 }));
    expect400(() => requiredInt(null, "status", { min: 0, max: 1 }));
    expect400(() => requiredInt(false, "status", { min: 0, max: 1 }));
  });

  it("批量 ID 去重、过滤非法值并限制上限", () => {
    expect(
      parseBatchIds(["a", "a", null, 1, {}, "b"], "ids", 10),
    ).toEqual(["a", "b"]);
    expect400(() => parseBatchIds([], "ids"));
    expect400(() => parseBatchIds(Array(3).fill("a"), "ids", 2));
  });

  it("分页参数有默认值且受限", () => {
    expect(parsePage({})).toEqual({ page: 1, pageSize: 20, skip: 0 });
    expect(parsePage({ page: "3", pageSize: "50" })).toEqual({
      page: 3,
      pageSize: 50,
      skip: 100,
    });
    expect(parsePage({ page: "-2", pageSize: "9999" })).toEqual({
      page: 1,
      pageSize: 100,
      skip: 0,
    });
    expect400(() => parsePage({ page: "10001" }));
    expect400(() => parsePage({ page: "99999999999999999999" }));
  });

  it("查询参数转字符串并限长", () => {
    expect(queryString({ q: " abc " }, "q")).toBe("abc");
    expect(queryString({}, "q")).toBeUndefined();
    expect400(() => queryString({ q: "a".repeat(11) }, "q", 10));
  });

  it("布尔值兼容字符串 true/false", () => {
    expect(optionalBoolean(undefined, "dryRun")).toBe(false);
    expect(optionalBoolean(true, "dryRun")).toBe(true);
    expect(optionalBoolean("false", "dryRun")).toBe(false);
    expect400(() => optionalBoolean("yes", "dryRun"));
  });
});
