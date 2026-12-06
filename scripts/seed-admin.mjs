import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { randomBytes, scryptSync } from "node:crypto";

// 与 server/utils/password.ts 保持一致：16 字节 salt + 16 字节 scrypt 输出
const SALT_LEN = 16;
const HASH_LEN = 16;
const MIN_PASSWORD_LENGTH = 12;
const MAX_PASSWORD_LENGTH = 200;
const MAX_USERNAME_LENGTH = 50;

const COMMON_PASSWORDS = new Set([
  "admin",
  "admin123",
  "password",
  "password123",
  "123456789012",
  "qwertyuiop123",
  "changeme1234",
  "xiageba12345",
]);

function hashPassword(plain) {
  if (!plain) throw new Error("密码不能为空");
  const N = 2 ** 14;
  const salt = randomBytes(SALT_LEN).toString("hex");
  const derived = scryptSync(plain, salt, HASH_LEN, { N, r: 8, p: 1 }).toString(
    "hex",
  );
  return `${salt}$${derived}`;
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

const username = process.argv[2] || process.env.ADMIN_USERNAME || "";
const password = process.argv[3] || process.env.ADMIN_PASSWORD || "";

if (!username || !password) {
  fail(
    "用法: node scripts/seed-admin.mjs <用户名> <密码>\n" +
      "或设置 ADMIN_USERNAME / ADMIN_PASSWORD 环境变量。\n" +
      "出于安全考虑，不再提供默认账号或默认密码。",
  );
}

if (username.length > MAX_USERNAME_LENGTH) {
  fail(`用户名不能超过 ${MAX_USERNAME_LENGTH} 个字符`);
}
if (password.length < MIN_PASSWORD_LENGTH) {
  fail(`密码至少需要 ${MIN_PASSWORD_LENGTH} 个字符`);
}
if (password.length > MAX_PASSWORD_LENGTH) {
  fail(`密码不能超过 ${MAX_PASSWORD_LENGTH} 个字符`);
}
if (password === username) {
  fail("密码不能与用户名相同");
}
if (COMMON_PASSWORDS.has(password.toLowerCase())) {
  fail("该密码过于常见，请更换为随机强密码（例如 openssl rand -base64 24）");
}

const connectionString = process.env.DATABASE_URL || "";
if (!connectionString) {
  fail("请在 .env 中设置 DATABASE_URL");
}

const pool = new Pool({ connectionString });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

async function main() {
  const existing = await prisma.admin.findUnique({
    where: { username },
  });

  if (existing) {
    console.log(`管理员 ${username} 已存在，跳过创建`);
    return;
  }

  await prisma.admin.create({
    data: { username, password: hashPassword(password) },
  });

  // 不输出密码，避免进入终端历史、构建日志与 CI 记录
  console.log(`管理员 ${username} 创建成功`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
