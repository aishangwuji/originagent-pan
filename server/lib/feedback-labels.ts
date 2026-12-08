/** 用户反馈类型的中文标签，通知与邮件共用，避免多处维护漂移 */
export const FEEDBACK_TYPE_LABELS: Record<string, string> = {
  BROKEN_LINK: "网盘链接失效",
  WRONG_CONTENT: "网盘内容错误",
  WRONG_CODE: "提取码错误",
  WRONG_QUALITY: "音质问题",
  WRONG_INFO: "信息错误",
};

export const getFeedbackTypeLabel = (type: string): string =>
  FEEDBACK_TYPE_LABELS[type] || type || "未知类型";
