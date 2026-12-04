import { describe, expect, it } from "vitest";
import {
  createSseParser,
  extractList,
  getByPath,
  interpolate,
  interpolateString,
  parseJsonObject,
} from "./mapping";

describe("getByPath", () => {
  it("按点路径取值", () => {
    expect(getByPath({ a: { b: [{ c: 1 }] } }, "a.b")).toEqual([{ c: 1 }]);
    expect(getByPath({ a: { b: 2 } }, "a.b")).toBe(2);
  });

  it("空路径返回原对象，缺失路径返回 undefined", () => {
    const data = { a: 1 };
    expect(getByPath(data, "")).toBe(data);
    expect(getByPath(data, "a.x.y")).toBeUndefined();
    expect(getByPath(null, "a")).toBeUndefined();
  });
});

describe("extractList", () => {
  it("按 list_path 取数组", () => {
    expect(extractList({ data: { list: [1, 2] } }, "data.list")).toEqual([1, 2]);
  });

  it("路径为空时：数组原样返回，对象当作单条", () => {
    expect(extractList([1, 2], "")).toEqual([1, 2]);
    expect(extractList({ a: 1 }, "")).toEqual([{ a: 1 }]);
  });

  it("路径命中非数组时返回空数组", () => {
    expect(extractList({ data: "x" }, "data")).toEqual([]);
    expect(extractList({}, "missing")).toEqual([]);
  });
});

describe("interpolateString", () => {
  it("替换 keyword / kw / item.xxx", () => {
    const vars = { keyword: "凡人", kw: "凡人修仙传", item: { id: "abc" } };
    expect(interpolateString("/s?q={keyword}", vars)).toBe("/s?q=凡人");
    expect(interpolateString("/s?q={kw}", vars)).toBe("/s?q=凡人修仙传");
    expect(interpolateString("/r?id={item.id}", vars)).toBe("/r?id=abc");
  });

  it("未知占位符原样保留", () => {
    expect(interpolateString("/x?{unknown}", { keyword: "k" })).toBe(
      "/x?{unknown}",
    );
  });

  it("替换值里的 $ 不会被当作替换模式", () => {
    expect(interpolateString("/s?q={keyword}", { keyword: "$&$1" })).toBe(
      "/s?q=$&$1",
    );
  });

  it("空模板直接返回", () => {
    expect(interpolateString("", { keyword: "k" })).toBe("");
  });
});

describe("interpolate", () => {
  it("递归替换对象与数组", () => {
    const result = interpolate(
      { id: "{item.id}", tags: ["{keyword}"], nested: { kw: "{kw}" } },
      { keyword: "k", kw: "kk", item: { id: 7 } },
    );
    expect(result).toEqual({ id: "7", tags: ["k"], nested: { kw: "kk" } });
  });

  it("数字 / 布尔 / null 原样返回", () => {
    expect(interpolate(1, { keyword: "k" })).toBe(1);
    expect(interpolate(null, { keyword: "k" })).toBeNull();
  });
});

describe("parseJsonObject", () => {
  it("解析合法 JSON，非法输入回落空对象", () => {
    expect(parseJsonObject('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonObject({ a: 1 })).toEqual({ a: 1 });
    expect(parseJsonObject("{bad")).toEqual({});
    expect(parseJsonObject("")).toEqual({});
    expect(parseJsonObject("[1,2]")).toEqual({});
  });
});

describe("createSseParser", () => {
  it("支持分块到达、多行 data、注释与非 JSON 帧", () => {
    const events: unknown[] = [];
    const parser = createSseParser((payload) => events.push(payload));

    parser.feed('data: {"a":1}\n\n');
    // 故意从中间切断
    parser.feed("data: [DO");
    parser.feed("NE]\n\n");
    parser.feed(": keep-alive\n\n");
    parser.feed("data: {bad json}\n\n");
    parser.feed('data: {"b":1,\ndata: "c":2}\n\n');
    parser.flush();

    expect(events).toEqual([
      { a: 1 },
      "[DONE]",
      { b: 1, c: 2 },
    ]);
  });

  it("流结束时 flush 会派发最后一行", () => {
    const events: unknown[] = [];
    const parser = createSseParser((payload) => events.push(payload));
    parser.feed('data: {"ok":true}');
    parser.flush();
    expect(events).toEqual([{ ok: true }]);
  });
});
