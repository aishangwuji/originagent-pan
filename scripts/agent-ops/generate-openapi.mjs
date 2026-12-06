#!/usr/bin/env node
/**
 * 从端点目录生成 OpenAPI 3.0 规范。
 *
 * 输出：docs/agent-ops/openapi.json（本地文件，已加入 .gitignore，不提交、不部署）。
 * 用法：node scripts/agent-ops/generate-openapi.mjs
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  OPS_API_BASE,
  OPS_ENDPOINTS,
} from "../../server/lib/ops/catalog.ts";

const here = dirname(fileURLToPath(import.meta.url));
const outputPath = resolve(here, "../../docs/agent-ops/openapi.json");
const serverUrl = process.env.OPS_OPENAPI_SERVER || "https://pan.originagent.cn";

const schemaFor = (field) => {
  if (field.type === "array") {
    return {
      type: "array",
      items: { type: "string" },
      description: field.description,
      ...(field.maximum ? { maxItems: field.maximum } : {}),
    };
  }

  const schema = {
    type: field.type,
    description: field.description,
  };
  if (field.enum) schema.enum = field.enum;
  if (field.minimum !== undefined) schema.minimum = field.minimum;
  if (field.maximum !== undefined) schema.maximum = field.maximum;
  return schema;
};

const paths = {};
for (const endpoint of OPS_ENDPOINTS) {
  const pathKey = `${OPS_API_BASE}${endpoint.path}`;
  paths[pathKey] ||= {};

  const parameters = (endpoint.params || []).map((param) => ({
    name: param.name,
    in: param.in,
    required: param.in === "path" ? true : Boolean(param.required),
    description: param.description,
    schema: {
      type: param.type,
      ...(param.enum ? { enum: param.enum } : {}),
      ...(param.minimum !== undefined ? { minimum: param.minimum } : {}),
      ...(param.maximum !== undefined ? { maximum: param.maximum } : {}),
    },
  }));

  const operation = {
    operationId: endpoint.action.replace(/\./g, "_"),
    summary: endpoint.summary,
    description: `${endpoint.description}\n\n所需作用域：\`${endpoint.scope}\`\n\n返回：${endpoint.returns}`,
    tags: [endpoint.scope.split(":")[0]],
    security: [{ bearerAuth: [] }],
    parameters,
    responses: {
      "200": {
        description: "成功",
        content: {
          "application/json": {
            schema: {
              type: "object",
              required: ["success", "data"],
              properties: {
                success: { type: "boolean", enum: [true] },
                data: { type: "object", additionalProperties: true },
              },
            },
          },
        },
      },
      "400": { $ref: "#/components/responses/BadRequest" },
      "401": { $ref: "#/components/responses/Unauthorized" },
      "403": { $ref: "#/components/responses/Forbidden" },
      "404": { $ref: "#/components/responses/NotFound" },
      "409": { $ref: "#/components/responses/Conflict" },
      "429": { $ref: "#/components/responses/RateLimited" },
      "500": { $ref: "#/components/responses/InternalError" },
    },
  };

  if (endpoint.body) {
    operation.requestBody = {
      required: endpoint.body.some((field) => field.required),
      content: {
        "application/json": {
          schema: {
            type: "object",
            properties: Object.fromEntries(
              endpoint.body.map((field) => [field.name, schemaFor(field)]),
            ),
            required: endpoint.body
              .filter((field) => field.required)
              .map((field) => field.name),
            additionalProperties: false,
          },
        },
      },
    };
  }

  paths[pathKey][endpoint.method.toLowerCase()] = operation;
}

const errorSchema = {
  type: "object",
  required: ["success", "error"],
  properties: {
    success: { type: "boolean", enum: [false] },
    error: {
      type: "object",
      required: ["code", "message"],
      properties: {
        code: {
          type: "string",
          enum: [
            "invalid_input",
            "unauthorized",
            "forbidden",
            "not_found",
            "conflict",
            "rate_limited",
            "upstream_error",
            "internal_error",
          ],
        },
        message: { type: "string" },
      },
    },
  },
};

const response = (description) => ({
  description,
  content: {
    "application/json": { schema: { $ref: "#/components/schemas/Error" } },
  },
});

const document = {
  openapi: "3.0.3",
  info: {
    title: "北搜 Agent 运维 API",
    version: "1.0.0",
    description:
      "供外部 Agent 以独立令牌调用的受控运维接口。所有调用受作用域、令牌级限流与审计约束。",
  },
  servers: [{ url: serverUrl }],
  security: [{ bearerAuth: [] }],
  tags: [
    { name: "status", description: "状态与健康" },
    { name: "search", description: "搜索线路与存档" },
    { name: "feedback", description: "用户反馈" },
    { name: "music", description: "音乐内容" },
    { name: "announcement", description: "公告" },
    { name: "ops", description: "运维动作" },
    { name: "audit", description: "调用审计" },
  ],
  paths,
  components: {
    securitySchemes: {
      bearerAuth: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "token_<lookupId>.<secret>",
        description: "管理员在后台「Agent 授权」中签发的独立令牌。",
      },
    },
    schemas: { Error: errorSchema },
    responses: {
      BadRequest: response("参数校验失败"),
      Unauthorized: response("缺少令牌或令牌无效"),
      Forbidden: response("作用域不足 / 令牌已吊销或过期"),
      NotFound: response("目标资源不存在"),
      Conflict: response("任务已在运行或状态冲突"),
      RateLimited: {
        ...response("调用过于频繁"),
        headers: {
          "Retry-After": {
            description: "建议等待的秒数",
            schema: { type: "integer" },
          },
        },
      },
      InternalError: response("服务端异常"),
    },
  },
};

await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${JSON.stringify(document, null, 2)}\n`, "utf8");

console.log(`OpenAPI 已生成：${outputPath}`);
console.log(`端点数量：${OPS_ENDPOINTS.length}`);
