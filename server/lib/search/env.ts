/**
 * 环境变量引用解析
 *
 * 线路配置保存在数据库，但令牌、密钥这类值不写进数据库，而是写成
 * `${ENV_NAME}`，运行时从服务器环境变量取值。这样即使数据库被导出，
 * 也不会带出凭证；代码仓库里也不需要出现任何真实值。
 */

const ENV_REF_PATTERN = /\$\{([A-Z][A-Z0-9_]*)\}/g;

export const resolveEnvRefs = <T>(value: T): T => {
  if (typeof value === "string") {
    return value.replace(ENV_REF_PATTERN, (_raw, name: string) => {
      const envValue = process.env[name];
      if (envValue === undefined || envValue === "") {
        throw new Error(`缺少环境变量：${name}`);
      }
      return envValue;
    }) as unknown as T;
  }

  if (Array.isArray(value)) {
    return value.map((item) => resolveEnvRefs(item)) as unknown as T;
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        resolveEnvRefs(item),
      ]),
    ) as T;
  }

  return value;
};
