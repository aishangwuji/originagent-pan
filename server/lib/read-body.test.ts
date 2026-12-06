import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";

import { readJsonBodyLimited, readRawBodyLimited } from "./read-body";

function makeEvent(chunks: Array<string | Buffer>, headers: Record<string, string> = {}) {
  const req = Readable.from(chunks) as any;
  req.headers = headers;
  return { node: { req }, method: "POST" } as any;
}

describe("readRawBodyLimited", () => {
  it("正常读取文本", async () => {
    const event = makeEvent([Buffer.from("hello"), Buffer.from(" world")]);
    await expect(readRawBodyLimited(event, 1024)).resolves.toBe("hello world");
  });

  it("Content-Length 超限直接拒绝", async () => {
    const event = makeEvent([Buffer.from("1234567890")], {
      "content-length": "9999",
    });
    await expect(readRawBodyLimited(event, 100)).rejects.toMatchObject({
      statusCode: 413,
    });
  });

  it("无 Content-Length 时按实际字节拒绝（chunked 绕过）", async () => {
    const event = makeEvent([Buffer.alloc(80), Buffer.alloc(80)]);
    await expect(readRawBodyLimited(event, 100)).rejects.toMatchObject({
      statusCode: 413,
    });
  });
});

describe("readJsonBodyLimited", () => {
  it("解析 JSON", async () => {
    const event = makeEvent([JSON.stringify({ a: 1 })]);
    await expect(readJsonBodyLimited(event, 1024)).resolves.toEqual({ a: 1 });
  });

  it("空体返回空对象", async () => {
    const event = makeEvent([]);
    await expect(readJsonBodyLimited(event, 1024)).resolves.toEqual({});
  });

  it("非法 JSON 返回 400", async () => {
    const event = makeEvent(["not json"]);
    await expect(readJsonBodyLimited(event, 1024)).rejects.toMatchObject({
      statusCode: 400,
    });
  });
});
