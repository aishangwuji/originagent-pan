export default defineNuxtPlugin(() => {
  // 主题固定为「航海图志」浅色：加载本地预设并把 light 锁到 <html>。
  // 颜色全部在 assets/css/theme-nautical.css 中以十六进制给出，
  // 不再需要为低版本浏览器单独注入 oklch 回退。
  const { load } = useThemeConfig();
  load();
});
