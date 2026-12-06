import { describe, expect, it } from "vitest";
import {
  AGENT_TOKEN_LITERAL_PREFIX,
  generateAgentToken,
  hashAgentToken,
  parseAgentToken,
  verifyAgentTokenHash,
} from "./token";

describe("Agent 令牌", () => {
  it("生成 token_<查找ID>.<密钥> 格式，并可被自身哈希校验", () => {
    const generated = generateAgentToken();

    expect(generated.plaintext.startsWith(AGENT_TOKEN_LITERAL_PREFIX)).toBe(true);
    expect(generated.tokenPrefix).toHaveLength(12);
    expect(generated.tokenSalt).toHaveLength(32);
    expect(generated.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(
      verifyAgentTokenHash(
        generated.plaintext,
        generated.tokenSalt,
        generated.tokenHash,
      ),
    ).toBe(true);
  });

  it("解析出查找 ID，密钥不参与数据库查询", () => {
    const generated = generateAgentToken();
    const parsed = parseAgentToken(generated.plaintext);

    expect(parsed).toEqual({
      tokenPrefix: generated.tokenPrefix,
      raw: generated.plaintext,
    });
  });

  it("篡改任意字符后哈希校验失败", () => {
    const generated = generateAgentToken();
    const tampered = `${generated.plaintext.slice(0, -1)}x`;

    expect(
      verifyAgentTokenHash(tampered, generated.tokenSalt, generated.tokenHash),
    ).toBe(false);
  });

  it("换盐后同一令牌哈希不匹配", () => {
    const generated = generateAgentToken();
    const otherSalt = "a".repeat(32);

    expect(
      verifyAgentTokenHash(
        generated.plaintext,
        otherSalt,
        generated.tokenHash,
      ),
    ).toBe(false);
    expect(hashAgentToken(generated.plaintext, otherSalt)).not.toBe(
      generated.tokenHash,
    );
  });

  it.each([
    ["缺少前缀", "abc_12345678.xxxxxxxxxxxxxxxxxxxx"],
    ["查找 ID 过短", "token_abc.xxxxxxxxxxxxxxxxxxxxxxxx"],
    ["缺少密钥", "token_12345678."],
    ["含空格", "token_12345678.xxxx xxxxxxxxxxxxxxxx"],
    ["非字符串", 123],
    ["空值", ""],
    ["超长", `token_12345678.${"a".repeat(300)}`],
  ])("格式非法（%s）直接拒绝", (_label, value) => {
    expect(parseAgentToken(value)).toBeNull();
  });

  it("哈希期望值格式异常时按不匹配处理", () => {
    const generated = generateAgentToken();
    expect(
      verifyAgentTokenHash(generated.plaintext, generated.tokenSalt, "bad"),
    ).toBe(false);
  });
});
