import { describe, expect, it } from "vitest";
import {
  generateOpenApiKey,
  hashOpenApiKey,
  parseOpenApiKey,
  verifyOpenApiKeyHash,
} from "./token";

describe("generateOpenApiKey", () => {
  it("生成 nsk_ 前缀且可被解析", () => {
    const key = generateOpenApiKey();
    expect(key.plaintext.startsWith("nsk_")).toBe(true);

    const parsed = parseOpenApiKey(key.plaintext);
    expect(parsed?.keyPrefix).toBe(key.keyPrefix);
  });

  it("每次生成的查找 ID 与密钥都不同", () => {
    const a = generateOpenApiKey();
    const b = generateOpenApiKey();
    expect(a.keyPrefix).not.toBe(b.keyPrefix);
    expect(a.plaintext).not.toBe(b.plaintext);
  });
});

describe("parseOpenApiKey", () => {
  it("拒绝缺前缀、缺分隔符与非法字符", () => {
    const samples = [
      "token_abcdefgh.abcdefghijklmnopqrstuvwxyz",
      "nsk_abcdefgh",
      "nsk_abc.def",
      "nsk_abcdefgh.short",
      `nsk_abcdefgh.${"a".repeat(200)}`,
      "",
      null,
      123,
    ];
    for (const sample of samples) {
      expect(parseOpenApiKey(sample)).toBeNull();
    }
  });

  it("接受合法长度与字符集", () => {
    const raw = `nsk_${"a".repeat(12)}.${"b".repeat(43)}`;
    expect(parseOpenApiKey(raw)).toEqual({
      keyPrefix: "a".repeat(12),
      raw,
    });
  });
});

describe("verifyOpenApiKeyHash", () => {
  it("完整令牌与盐匹配时通过", () => {
    const key = generateOpenApiKey();
    expect(
      verifyOpenApiKeyHash(key.plaintext, key.keySalt, key.keyHash),
    ).toBe(true);
  });

  it("篡改令牌或盐后失败", () => {
    const key = generateOpenApiKey();
    expect(
      verifyOpenApiKeyHash(`${key.plaintext}x`, key.keySalt, key.keyHash),
    ).toBe(false);
    expect(
      verifyOpenApiKeyHash(key.plaintext, `${key.keySalt}x`, key.keyHash),
    ).toBe(false);
  });

  it("非法哈希格式直接失败，不抛错", () => {
    const key = generateOpenApiKey();
    expect(verifyOpenApiKeyHash(key.plaintext, key.keySalt, "xyz")).toBe(false);
  });

  it("哈希是完整令牌 + 盐的 SHA-256", () => {
    const key = generateOpenApiKey();
    expect(key.keyHash).toBe(hashOpenApiKey(key.plaintext, key.keySalt));
    expect(key.keyHash).toMatch(/^[a-f0-9]{64}$/);
  });
});
