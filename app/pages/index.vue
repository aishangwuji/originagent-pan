<script setup lang="ts">
import { TrashIcon, CircleCheck, Compass } from "@lucide/vue";
import SearchBarBig from "~/components/SearchBarBig.vue";
import { useMounted } from "@vueuse/core";

defineOptions({
  name: "IndexPage",
});

definePageMeta({ hideHeaderSearch: true });

const searchStore = useSearchStore();
const searchBarRef = useTemplateRef("searchBarRef");

interface HotWord {
  word: string;
  weight: number;
  type: "resource";
}

const [{ data: hotwordsData }, { siteTitle, siteShortTitle }] =
  await Promise.all([
    useFetch<{ data: HotWord[] }>("/api/hotwords", {
      key: "home-hotwords",
      server: true,
      default: () => ({ data: [] }),
    }),
    useSiteSeo(),
  ]);

const hotwords = computed(() => hotwordsData.value?.data || []);

// 站点短标题接口失败时用品牌名兜底，避免卷首出现空标题
const siteName = computed(() => siteShortTitle || "北搜");

const hasHotwords = computed(() => hotwords.value.length > 0);
const hasHistory = computed(() => searchStore.searchHistory.length > 0);

const isMounted = useMounted();

const showHistorySection = computed(() => {
  if (hasHotwords.value) return true;
  if (isMounted.value && hasHistory.value) return true;
  return false;
});

const activeHistoryTab = ref(hasHotwords.value ? "hot" : "history");

useSeoMeta({
  titleTemplate: siteTitle,
  ogUrl: absoluteUrl("/"),
  ogImage: absoluteUrl("/img/og-image.png"),
});

useHead({
  link: [{ rel: "canonical", href: absoluteUrl("/") }],
});

const clearHistory = () => {
  searchStore.clearSearchHistory();
};

const handleHotwordClick = (hotword: HotWord) => {
  searchStore.searchType = "resource";
  nextTick(() => {
    searchBarRef.value?.handleSearch(hotword.word);
  });
};
</script>

<template>
  <header class="nautical-hero mb-8">
    <p class="hero-eyebrow">
      <Compass class="size-3.5" aria-hidden="true" />
      POLARIS · 北搜
    </p>
    <h1 class="hero-title">
      找网盘资源，<span class="hero-brand">{{ siteName }}</span
      >帮你搞定
    </h1>
    <p class="hero-subtitle">
      输入关键词，沿着星图找到你要的那份资源。
    </p>
    <SearchBarBig ref="searchBarRef" />
    <div class="hero-badges">
      <span class="flex items-center"
        ><CircleCheck class="w-4 h-4 mr-1" />百万网盘资源</span
      >
      <span class="flex items-center"
        ><CircleCheck class="w-4 h-4 mr-1" />链接有效性检测</span
      >
      <span class="flex items-center"
        ><CircleCheck class="w-4 h-4 mr-1" />真免费无广告</span
      >
    </div>
    <div class="hero-subtitle md:hidden !mt-4">
      打开浏览器菜单，点击加入书签不迷路
    </div>
  </header>

  <AnnouncementDisplay />

  <section
    v-if="showHistorySection"
    class="mb-8"
    aria-labelledby="history-title"
  >
    <UTabs
      v-model="activeHistoryTab"
      color="primary"
      variant="link"
      :ui="{
        content: 'mt-1',
      }"
      :items="[
        {
          label: '热门搜索',
          icon: 'i-lucide-flame',
          value: 'hot',
          slot: 'hot',
          disabled: !hasHotwords,
        },
        {
          label: '搜索历史',
          icon: 'i-lucide-history',
          value: 'history',
          slot: 'history',
        },
      ]"
    >
      <template #list-trailing>
        <div class="flex ml-auto">
          <button
            v-if="
              activeHistoryTab === 'history' &&
              searchStore.searchHistory.length > 0
            "
            class="flex items-center gap-1 opacity-65 hover:opacity-90 transition-all px-2"
            @click="clearHistory"
            aria-label="清空搜索历史"
          >
            <TrashIcon class="w-3.5 h-3.5" />
            清空
          </button>
        </div>
      </template>

      <template #hot>
        <div class="flex flex-wrap gap-2">
          <UButton
            v-for="hotword in hotwords"
            :key="hotword.word"
            color="neutral"
            variant="outline"
            size="lg"
            :ui="{
              base: 'ring-default',
            }"
            @click="handleHotwordClick(hotword)"
          >
            {{ hotword.word }}
          </UButton>
        </div>
      </template>

      <template #history>
        <div class="flex flex-wrap gap-2 transition-all duration-300">
          <div v-if="searchStore.searchHistory.length === 0" class="text-muted">
            暂无搜索历史
          </div>
          <UButton
            v-else
            v-for="keyword in searchStore.searchHistory"
            :key="keyword"
            color="neutral"
            variant="outline"
            size="lg"
            :ui="{
              base: 'ring-default',
            }"
            @click="searchBarRef?.handleSearch(keyword)"
          >
            {{ keyword }}
          </UButton>
        </div>
      </template>
    </UTabs>
  </section>
</template>
