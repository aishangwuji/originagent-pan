import { listProviders } from "#server/lib/search";

/**
 * 管理端线路类型元数据。
 *
 * 前端据此渲染类型下拉与示例模板，新增 provider 无需改前端代码。
 */
export default defineEventHandler(() => ({
  data: listProviders(),
}));
