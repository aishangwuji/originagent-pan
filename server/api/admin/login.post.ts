import { prisma } from "#server/lib/prisma";
import { issueTokens } from "#server/utils/auth";
import { verifyPassword } from "#server/utils/password";

export default defineEventHandler(async (event) => {
  const body = await readBody(event);
  const { username, password } = body;

  if (!username || !password) {
    throw createError({ statusCode: 400, message: "用户名和密码不能为空" });
  }
  if (typeof username !== "string" || typeof password !== "string") {
    throw createError({ statusCode: 400, message: "用户名或密码格式错误" });
  }
  // 限长既匹配数据库列宽，也避免超长输入进入同步 scrypt 阻塞事件循环。
  if (username.length > 50 || password.length > 200) {
    throw createError({ statusCode: 400, message: "用户名或密码格式错误" });
  }

  // 早期版本可能创建过 admin/admin，这里直接拒绝，
  // 强制使用 seed-admin 重新设置强密码。
  if (username === "admin" && password === "admin") {
    throw createError({
      statusCode: 403,
      message: "默认管理员口令已禁用，请重新设置管理员密码",
    });
  }

  const admin = await prisma.admin.findUnique({
    where: { username },
  });

  if (!admin) {
    // 即使不存在也走一次轻量验证，避免枚举计时攻击
    verifyPassword("dummy", `${"0".repeat(32)}$${"0".repeat(32)}`);
    throw createError({ statusCode: 401, message: "用户名或密码错误" });
  }

  const { ok } = verifyPassword(password, admin.password);
  if (!ok) {
    throw createError({ statusCode: 401, message: "用户名或密码错误" });
  }

  const tokens = issueTokens(admin.username);

  return {
    id: admin.id,
    username: admin.username,
    ...tokens,
  };
});
