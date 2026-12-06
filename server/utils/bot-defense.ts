import type { H3Event } from "h3";
import {
  evaluateBotDefense,
  getBotDefenseConfig,
  getBotDefenseSecret,
} from "#server/lib/bot-defense";
import { getTokenFromEvent, verifyToken } from "#server/utils/auth";
import { consumeDailyQuota } from "#server/lib/daily-quota";
import { getClientIp } from "#server/lib/client-ip";

/**
 * 匿名调用高成本接口的每日上限（按客户端 IP）。
 * 验证码是主防线；这里在验证码未配置、密钥失效或对方绕过验证码时兜底。
 */
const DAILY_QUOTAS: Record<string, number> = {
  "/api/source/geturl": 500,
  "/api/source/tree": 200,
  "/api/ai-search": 60,
};

let warnedMissingKeys = false;

function isAdminRequest(event: H3Event): boolean {
  try {
    const adminToken = getTokenFromEvent(event);
    return Boolean(adminToken && verifyToken(adminToken, "access"));
  } catch {
    // ADMIN_SECRET 未配置时视为无管理员通道
    return false;
  }
}

/**
 * BOT 防御闸门（nitro 自动导入，受保护接口 handler 顶部调用）
 *
 * 放行顺序：
 * 1. 后台管理员携带合法 Bearer Token → 放行（后台自身预览不受影响）
 * 2. 超过该接口的每日匿名配额 → 429
 * 3. 未启用防御 / 接口不在保护列表 → 放行
 * 4. 验证码类型已选但密钥未配置 → 跳过验证码（保持站点可用），仅依赖配额与限流
 * 5. 请求头 x-captcha-pass 携带未过期通行令牌 → 放行
 * 6. 否则抛 403，data.code = CAPTCHA_REQUIRED，前端 captchaFetch 据此拉起验证码
 *
 * 用法：await assertBotDefense(event, "/api/source/geturl");
 */
export async function assertBotDefense(
  event: H3Event,
  apiPath: string,
): Promise<void> {
  // 管理员不受验证码与匿名配额限制
  if (isAdminRequest(event)) return;

  const dailyLimit = DAILY_QUOTAS[apiPath];
  if (dailyLimit) {
    const quota = await consumeDailyQuota(
      apiPath.replace(/[^a-zA-Z0-9]+/g, "_"),
      getClientIp(event),
      dailyLimit,
    );
    if (!quota.allowed) {
      setResponseHeader(event, "retry-after", 3600);
      throw createError({
        statusCode: 429,
        message: "今日请求次数已达上限，请明天再试",
        data: { code: "DAILY_QUOTA_EXCEEDED" },
      });
    }
  }

  const config = await getBotDefenseConfig();
  if (config.captchaType === "none") return;
  if (!config.protectedApis.includes(apiPath)) return;

  // 类型已选但密钥没填：此时无法完成二次校验，直接拒绝会让整站不可用。
  // 退化为「配额 + 限流」模式，并在日志中明确提示管理员补齐密钥。
  if (!config.siteKey || !config.secretKey) {
    if (!warnedMissingKeys) {
      warnedMissingKeys = true;
      console.warn(
        "[bot-defense] 已选择验证码类型但缺少 siteKey/secretKey，验证码校验暂未生效",
      );
    }
    return;
  }

  const captchaPass = getHeader(event, "x-captcha-pass") || "";
  const result = evaluateBotDefense(config, {
    apiPath,
    captchaPass,
    secret: getBotDefenseSecret(),
  });

  if (!result.ok) {
    throw createError({
      statusCode: 403,
      message: "需要人机验证",
      data: {
        code: "CAPTCHA_REQUIRED",
        captchaType: result.captchaType,
        siteKey: result.siteKey,
      },
    });
  }
}
