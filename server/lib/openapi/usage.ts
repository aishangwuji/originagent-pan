/**
 * 开放 API 调用流水。
 *
 * 只记录已识别到 Key 的请求（含越权与超额被拒），不保存原始 IP：
 * 以「IP + 进程随机盐」做 SHA-256 并截断，既可关联同一来源，又不可逆。
 * 写入失败只记服务端日志，不能影响业务响应。
 */
import { createHash, randomBytes } from "node:crypto";
import { prisma } from "#server/lib/prisma";

const IP_PEPPER = randomBytes(16);

export interface OpenApiCallEntry {
  keyId: string;
  tenantId: string;
  action: string;
  method: string;
  path: string;
  statusCode: number;
  durationMs: number;
  resultCount: number;
  ip: string | null;
  error?: string;
}

export const hashOpenApiIp = (ip: string | null): string => {
  if (!ip) return "";
  return createHash("sha256")
    .update(ip)
    .update(IP_PEPPER)
    .digest("hex")
    .slice(0, 32);
};

export const recordOpenApiCall = async (
  entry: OpenApiCallEntry,
): Promise<void> => {
  try {
    await prisma.apiRequestLog.create({
      data: {
        keyId: entry.keyId.slice(0, 32),
        tenantId: entry.tenantId.slice(0, 32),
        action: entry.action.slice(0, 40),
        method: entry.method.slice(0, 10),
        path: entry.path.slice(0, 200),
        statusCode: entry.statusCode,
        durationMs: Math.max(0, Math.round(entry.durationMs)),
        resultCount: Math.max(0, Math.round(entry.resultCount)),
        ipHash: hashOpenApiIp(entry.ip),
        error: (entry.error || "").slice(0, 300),
      },
    });
  } catch (err) {
    console.error("[openapi] 调用流水写入失败", err);
  }
};
