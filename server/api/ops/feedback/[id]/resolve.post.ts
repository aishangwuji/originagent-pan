/**
 * 处理用户反馈（PENDING -> DONE，幂等）。
 *
 * 默认不发邮件；只有显式 notify=true 且用户填写了邮箱时才触发通知，
 * 避免 Agent 批量处理时造成重复打扰。
 */
import { prisma } from "#server/lib/prisma";
import { sendFeedbackResolvedEmail } from "#server/lib/email";
import { getFeedbackTypeLabel } from "#server/lib/feedback-labels";
import { sendAdminNotice } from "#server/lib/notice";
import { defineOpsHandler, setAuditDraft } from "#server/lib/ops/handler";
import { OpsError } from "#server/lib/ops/errors";
import { optionalBoolean, readJsonBody } from "#server/lib/ops/validate";

export default defineOpsHandler(
  { scope: "feedback:write", action: "feedback.resolve" },
  async (event, agent) => {
    const id = getRouterParam(event, "id");
    if (!id) throw new OpsError(400, "invalid_input", "缺少反馈 ID");

    const body = await readJsonBody(event);
    const notify = optionalBoolean(body.notify, "notify");

    const before = await prisma.feedback.findUnique({ where: { id } });
    if (!before) throw new OpsError(404, "not_found", "反馈不存在");

    const result = await prisma.feedback.updateMany({
      where: { id, status: "PENDING" },
      data: {
        status: "DONE",
        resolvedBy: `agent:${agent.name}`.slice(0, 100),
        resolvedAt: new Date(),
      },
    });

    let notified = false;
    if (result.count > 0 && notify && before.email) {
      try {
        await sendFeedbackResolvedEmail(
          before.email,
          before.musicId,
          before.musicTitle,
          before.musicArtist,
          before.type,
        );
        notified = true;
      } catch (err) {
        console.error("[ops] 反馈通知邮件发送失败", err);
      }
    }

    // 管理员侧回执：与是否给用户发邮件无关，仅用于提醒处理结果
    if (result.count > 0) {
      const summary = [
        `类型：${getFeedbackTypeLabel(before.type)}`,
        `歌曲：${before.musicTitle} - ${before.musicArtist}`,
        `处理人：agent:${agent.name}`,
        `反馈 ID：${before.id}`,
        `已通知用户：${notified ? "是" : "否"}`,
      ]
        .filter(Boolean)
        .join("\n");

      event.waitUntil(
        sendAdminNotice(`反馈已处理：${before.musicTitle}`, summary).catch(
          (error) => {
            console.error("[ops] 处理完成提醒发送失败", error);
          },
        ),
      );
    }

    setAuditDraft(event, {
      targetType: "feedback",
      targetId: id,
      before: { status: before.status },
      after: { status: "DONE", notified },
    });

    return {
      id,
      changed: result.count > 0,
      status: "DONE",
      notified,
    };
  },
);
