<script setup lang="ts">
definePageMeta({ layout: false });
defineOptions({ name: "PreviewNauticalPage" });

const items = [
  { label: "最新音乐", icon: "music", lines: ["漫长的岁月 - 大头针", "成都(女声版) - 石川小町", "九月的风停在九月底 - 王一佳"] },
  { label: "最新资源", icon: "folder", lines: ["白粉飞：洛城新章 (2026)", "野生的大魔王出现了 1-2", "恋爰博士 (2026) S01E"] },
  { label: "短剧", icon: "clapper", lines: ["短剧:满级直女整顿贵族", "短剧:小姐她装穷上学", "短剧:墨爷，您家七七找"] },
  { label: "电影", icon: "film", lines: ["功夫女足 4K SDR HQ", "蜘蛛侠：崭新之日 (2022)", "坠落2：死点 (2026)"] },
];
</script>

<template>
  <div>
    <NauticalBackdrop />

    <UHeader :ui="{ center: 'hidden md:flex' }">
      <template #left>
        <NuxtLink to="/" class="brand-lockup me-1">
          <NauticalMark class="brand-mark" />
          <span class="brand-words">
            <span class="brand-name">下歌吧<span class="brand-star">✦</span></span>
            <span class="brand-latin">CHART OF SOUND</span>
          </span>
        </NuxtLink>
        <UButton color="neutral" variant="ghost" square aria-label="返回">
          <span class="text-lg">‹</span>
        </UButton>
      </template>

      <UNavigationMenu
        :items="[
          { label: '公告列表', to: '/announcement' },
          { label: '百度小说', to: '/book' },
        ]"
      />

      <template #right>
        <div class="flex items-center gap-2">
          <UInput placeholder="搜你想要的网盘资源" size="md" variant="none" class="w-64 nautical-compact-search" />
          <UButton color="neutral" variant="ghost" square aria-label="主题设置">
            <span class="text-base">◈</span>
          </UButton>
        </div>
      </template>
    </UHeader>

    <UMain class="nautical-content flex-1 pt-6">
      <div class="mx-auto px-2 max-w-6xl">
        <header class="nautical-hero mb-2">
          <p class="hero-eyebrow">A CHART FOR MUSIC &amp; DISCOVERY</p>
          <h1 class="hero-title">
            找网盘资源，<span class="hero-brand">下歌吧</span>帮你搞定
          </h1>
          <p class="hero-subtitle">沿着经纬线，打捞音乐与网盘里的每一份宝藏。</p>

          <SearchBarBig />

          <div class="hero-badges">
            <span class="flex items-center">✓ 百万网盘资源</span>
            <span class="flex items-center">✓ 链接有效性检测</span>
            <span class="flex items-center">✓ 真免费无广告</span>
          </div>
        </header>

        <section class="mb-8 mt-6">
          <div class="flex flex-wrap gap-2">
            <UButton v-for="w in ['无可替代', '一瓯春', '我不是大师', '余红旧事', '兰香如故']" :key="w" color="neutral" variant="outline" size="lg">{{ w }}</UButton>
          </div>
        </section>

        <section class="mb-8">
          <UTabs
            :items="[
              { label: '资源分类', value: 'category', icon: 'i-lucide-folder-kanban' },
              { label: '热门影视', value: 'douban', icon: 'i-lucide-flame' },
              { label: '番组放送', value: 'bangumi', icon: 'i-lucide-calendar-days' },
            ]"
            variant="link"
            color="primary"
          />
          <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 md:gap-4 mt-3">
            <UCard v-for="card in items" :key="card.label" :ui="{ root: 'nautical-card--rail overflow-visible', body: 'flex flex-col px-3 py-4' }">
              <div class="flex items-center gap-2 mb-3">
                <span class="size-6 rounded-sm bg-primary/10 text-primary grid place-items-center text-xs">♪</span>
                <h3 class="font-medium truncate">{{ card.label }}</h3>
              </div>
              <div class="space-y-1.5 pb-2 border-b border-default">
                <div v-for="line in card.lines" :key="line" class="text-sm truncate">
                  <span class="text-primary/70 mr-1">•</span>{{ line }}
                </div>
              </div>
              <UButton variant="link" class="justify-center mt-2 -mb-2">查看更多 →</UButton>
            </UCard>
          </div>
        </section>

        <section>
          <div class="grid grid-cols-2 md:grid-cols-4 gap-3">
            <UCard v-for="i in 4" :key="i" :ui="{ root: 'nautical-card--poster relative', body: 'p-0 sm:p-0' }">
              <div class="aspect-2/3 bg-[var(--parchment-dark)] flex items-end p-2">
                <div class="text-white">
                  <h3 class="font-medium text-sm">海报标题 {{ i }}</h3>
                  <p class="text-xs text-white/80">副标题 / 年份</p>
                </div>
              </div>
            </UCard>
          </div>
        </section>

        <UCard class="mt-8">
          <h3 class="font-title text-lg mb-2">航海图志 · 组件样式</h3>
          <p class="text-muted text-sm mb-4">羊皮纸 / 墨色 / 朱砂 / 古金 / 海图蓝；双线画框、衬线排版、经纬网格。</p>
          <div class="flex flex-wrap gap-2">
            <UButton>主按钮</UButton>
            <UButton color="neutral" variant="outline">次按钮</UButton>
            <UButton color="primary" variant="soft">柔主色</UButton>
            <UButton variant="link">链接按钮</UButton>
          </div>
        </UCard>
      </div>
    </UMain>

    <UFooter>
      <div class="ornament-rule w-full mb-2"><span class="ornament-star">✦</span></div>
      <p class="footer-motto mb-2">A CHART FOR MUSIC &amp; DISCOVERY</p>
      <p>© 2015-2026 下歌吧 - 公开网盘资源搜索引擎</p>
    </UFooter>
  </div>
</template>
