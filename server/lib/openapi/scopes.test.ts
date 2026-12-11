import { describe, expect, it } from "vitest";
import {
  isOpenApiScope,
  openApiScopesAllow,
  OPEN_API_SCOPE_LABELS,
  OPEN_API_SCOPES,
} from "./scopes";

describe("isOpenApiScope", () => {
  it("只接受目录中的值", () => {
    for (const scope of OPEN_API_SCOPES) {
      expect(isOpenApiScope(scope)).toBe(true);
      expect(OPEN_API_SCOPE_LABELS[scope]).toBeTruthy();
    }
    expect(isOpenApiScope("search:write")).toBe(false);
    expect(isOpenApiScope("*")).toBe(false);
    expect(isOpenApiScope(null)).toBe(false);
  });
});

describe("openApiScopesAllow", () => {
  it("精确匹配", () => {
    expect(openApiScopesAllow(["search:read"], "search:read")).toBe(true);
    expect(openApiScopesAllow(["search:read"], "resolve:read")).toBe(false);
  });

  it("支持 * 与 scope:*", () => {
    expect(openApiScopesAllow(["*"], "resolve:read")).toBe(true);
    expect(openApiScopesAllow(["search:*"], "search:read")).toBe(true);
    expect(openApiScopesAllow(["search:*"], "meta:read")).toBe(false);
  });

  it("空数组视为无权限", () => {
    expect(openApiScopesAllow([], "search:read")).toBe(false);
  });
});
