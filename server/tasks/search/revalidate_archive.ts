import { acquireLock } from "#server/lib/lock";
import {
  REVALIDATE_LOCK_KEY,
  revalidateArchivedLinks,
} from "#server/lib/searchArchive";

const LOCK_KEY = REVALIDATE_LOCK_KEY;
/** 任务每 15 分钟触发，TTL 小于周期；持有期间自动续期，崩溃后最多 9 分钟释放 */
const LOCK_TTL = 540;

/**
 * 滚动复检归档链接。
 *
 * 第三方分享（尤其是需要对方转存的线路）寿命有限，归档不能写入后永久信任。
 * 本任务按来源形态分批复检：换链型更频繁，直链型按天抽检；只更新内部状态，
 * 不改变对外展示字段。
 */
export default defineTask({
  meta: {
    name: "search:revalidate_archive",
    description: "滚动复检搜索归档链接，淘汰失效分享",
  },
  async run(): Promise<{
    result: {
      success: boolean;
      message: string;
      checked?: number;
      valid?: number;
      invalid?: number;
      unknown?: number;
    };
  }> {
    const lockRes = await acquireLock(LOCK_KEY, { ttlSeconds: LOCK_TTL });
    if (!lockRes.acquired) {
      if (lockRes.reason === "locked") {
        return {
          result: {
            success: true,
            message: "已有归档复检任务在运行，本次跳过。",
          },
        };
      }
      // 复检只是读 + 更新状态，没有并发删除风险；Redis 不可用时降级执行
      console.warn(
        "[revalidate_archive] Redis 不可用，无法协调多实例，本次将退化为每实例各执行一次",
      );
    }

    try {
      const summary = await revalidateArchivedLinks();
      if (summary.skipped) {
        return {
          result: {
            success: false,
            message: "链接检测服务不可用，本轮跳过",
          },
        };
      }

      console.log(
        `[revalidate_archive] 复检 ${summary.checked} 条 | 有效 ${summary.valid} | 失效 ${summary.invalid} | 未知 ${summary.unknown}`,
      );

      return {
        result: {
          success: true,
          message: `复检完成，共 ${summary.checked} 条`,
          checked: summary.checked,
          valid: summary.valid,
          invalid: summary.invalid,
          unknown: summary.unknown,
        },
      };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("[revalidate_archive] 执行失败：", err);
      return { result: { success: false, message } };
    } finally {
      if (lockRes.acquired) {
        await lockRes.lock.release();
      }
    }
  },
});
