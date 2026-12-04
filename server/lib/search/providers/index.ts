/**
 * 线路类型注册入口
 *
 * 新增一个「需要写代码」的线路类型时，只需：
 * 1. 在本目录新建 xxx.ts，导出实现 SearchProvider 的对象；
 * 2. 加到下面的 ALL_PROVIDERS 数组里。
 *
 * 只做配置就能接的站点（JSON / SSE / 二次换链）不需要加这里，
 * 直接用内置的 api 类型即可。
 */
import { registerProvider } from "../registry";
import { apiProvider } from "./api";
import { htmlProvider } from "./html";
import { pansouProvider } from "./pansou";

export const ALL_PROVIDERS = [apiProvider, htmlProvider, pansouProvider];

for (const provider of ALL_PROVIDERS) {
  registerProvider(provider);
}
