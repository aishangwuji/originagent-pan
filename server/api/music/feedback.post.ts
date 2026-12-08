import { prisma } from "#server/lib/prisma";
import { readJsonBodyLimited } from "#server/lib/read-body";
import { getFeedbackTypeLabel } from "#server/lib/feedback-labels";
import { sendAdminNotice } from "#server/lib/notice";

const FEEDBACK_TYPES = [
  "BROKEN_LINK",
  "WRONG_CONTENT",
  "WRONG_CODE",
  "WRONG_QUALITY",
  "WRONG_INFO",
] as const;

type FeedbackType = (typeof FEEDBACK_TYPES)[number];

function isFeedbackType(value: unknown): value is FeedbackType {
  return (
    typeof value === "string" &&
    (FEEDBACK_TYPES as readonly string[]).includes(value)
  );
}

export default defineEventHandler(async (event) => {
  const body = await readJsonBodyLimited<{
    musicId?: string;
    type?: string;
    description?: string;
    email?: string;
  }>(event);
  const { musicId, type, description, email } = body;

  if (!musicId) {
    throw createError({ statusCode: 400, message: "缺少音乐ID" });
  }
  if (typeof musicId !== "string" || musicId.length > 32) {
    throw createError({ statusCode: 400, message: "音乐ID格式错误" });
  }

  if (!isFeedbackType(type)) {
    throw createError({
      statusCode: 400,
      message: "无效的反馈类型",
    });
  }

  if (description !== undefined && typeof description !== "string") {
    throw createError({ statusCode: 400, message: "补充说明格式错误" });
  }
  if (description && description.length > 100) {
    throw createError({
      statusCode: 400,
      message: "补充说明最多100字",
    });
  }

  // 验证邮箱格式（如果提供）
  if (email) {
    if (typeof email !== "string" || email.length > 254) {
      throw createError({ statusCode: 400, message: "邮箱格式不正确" });
    }
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      throw createError({
        statusCode: 400,
        message: "邮箱格式不正确",
      });
    }
  }

  const music = await prisma.music.findUnique({
    where: { id: musicId },
    select: { id: true, title: true, artist: true },
  });

  if (!music) {
    throw createError({ statusCode: 404, message: "音乐不存在" });
  }

  const feedback = await prisma.feedback.create({
    data: {
      musicId: music.id,
      musicTitle: music.title,
      musicArtist: music.artist,
      type,
      description: description || "",
      email: email || "",
    },
  });

  // 管理员提醒不阻塞用户提交；发送失败只记日志。
  // 不把用户邮箱写进外部推送内容，联系方式留在后台查看，减少 PII 外流。
  const summary = [
    `类型：${getFeedbackTypeLabel(type)}`,
    `歌曲：${music.title} - ${music.artist}`,
    description ? `说明：${description}` : "",
    `反馈 ID：${feedback.id}`,
  ]
    .filter(Boolean)
    .join("\n");

  event.waitUntil(
    sendAdminNotice(`新用户反馈：${getFeedbackTypeLabel(type)}`, summary).catch(
      (error) => {
        console.error("[反馈] 管理员提醒发送失败", error);
      },
    ),
  );

  return { success: true, id: feedback.id };
});
