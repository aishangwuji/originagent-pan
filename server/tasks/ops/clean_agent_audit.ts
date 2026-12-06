/**
 * Agent 审计日志保留 90 天。
 *
 * 审计只用于追溯最近的自动化操作；过期记录按天批量删除，避免表无限增长。
 */
import { prisma } from "#server/lib/prisma";

const RETENTION_DAYS = 90;

export default defineTask({
  meta: {
    name: "ops:clean_agent_audit",
    description: "清理超过保留期的 Agent 调用审计",
  },
  async run(): Promise<{ result: { deleted: number } }> {
    const cutoff = new Date(Date.now() - RETENTION_DAYS * 86400_000);
    const { count } = await prisma.agentAuditLog.deleteMany({
      where: { createdAt: { lt: cutoff } },
    });
    if (count > 0) {
      console.log(`[agent-audit] 清理 ${count} 条超过 ${RETENTION_DAYS} 天的记录`);
    }
    return { result: { deleted: count } };
  },
});
