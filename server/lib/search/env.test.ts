import { afterEach, describe, expect, it } from "vitest";
import { resolveEnvRefs } from "./env";

const ENV_NAME = "DEMO_SEARCH_TOKEN";

afterEach(() => {
  delete process.env[ENV_NAME];
});

describe("resolveEnvRefs", () => {
  it("递归解析字符串、对象和数组中的引用", () => {
    process.env[ENV_NAME] = "secret-123";

    expect(
      resolveEnvRefs({
        headers: { Authorization: `Bearer \${${ENV_NAME}}` },
        params: [`\${${ENV_NAME}}`, 1, null],
      }),
    ).toEqual({
      headers: { Authorization: "Bearer secret-123" },
      params: ["secret-123", 1, null],
    });
  });

  it("非字符串原样返回", () => {
    expect(resolveEnvRefs(1)).toBe(1);
    expect(resolveEnvRefs(null)).toBeNull();
    expect(resolveEnvRefs(undefined)).toBeUndefined();
  });

  it("变量缺失时明确报错，不把占位符发出去", () => {
    expect(() => resolveEnvRefs(`Bearer \${${ENV_NAME}}`)).toThrow(
      `缺少环境变量：${ENV_NAME}`,
    );
  });

  it("空字符串视为缺失", () => {
    process.env[ENV_NAME] = "";
    expect(() => resolveEnvRefs(`\${${ENV_NAME}}`)).toThrow(/缺少环境变量/);
  });
});
