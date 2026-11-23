<script setup lang="ts">
import { useRouter } from "vue-router";
import { useMusicStore, storeToRefs } from "~/stores/music";
import {
  Search,
  X,
  Music,
  FolderOpen,
  Sparkles,
  Compass,
} from "@lucide/vue";
import SearchSuggestions from "./SearchSuggestions.vue";
import { useMounted } from "@vueuse/core";

const props = defineProps<{
  modelValue?: string;
}>();

const emit = defineEmits<{
  (e: "update:modelValue", value: string): void;
  (e: "search", value: string): void;
}>();

const router = useRouter();
const musicStore = useMusicStore();
const { searchType } = storeToRefs(musicStore);

const isMounted = useMounted();

const MAX_KEYWORD_LENGTH = 30;

const searchQuery = ref(props.modelValue || "");
const isInputFocused = ref(false);
const showSuggestions = ref(false);

const searchInput = ref(null);

const getNativeInput = (): HTMLInputElement | undefined => {
  const inst = searchInput.value as any;
  const r = inst?.inputRef;
  if (!r) return undefined;
  // inputRef 可能是 Ref（需取 .value），也可能是已解包的元素
  return typeof r === "object" && "value" in r && !("nodeType" in r)
    ? r.value
    : r;
};

onMounted(() => {
  if (document.activeElement === getNativeInput()) {
    isInputFocused.value = true;
  }
});

// 监听父组件传参
watch(
  () => props.modelValue,
  (val) => {
    if (val !== searchQuery.value) {
      searchQuery.value = val || "";
    }
  },
);

// v-model 仅在汉字落盘/输入完成后触发 watch
watch(searchQuery, (val) => {
  let value = val || "";
  if (value.length > MAX_KEYWORD_LENGTH) {
    value = value.slice(0, MAX_KEYWORD_LENGTH);
    searchQuery.value = value;
  }
  emit("update:modelValue", value);
});

const handleSearch = (keywords?: string) => {
  let q = keywords ? keywords.trim() : searchQuery.value.trim();
  if (!q) return;
  if (q.length > MAX_KEYWORD_LENGTH) {
    q = q.slice(0, MAX_KEYWORD_LENGTH);
  }

  musicStore.addSearchHistory(q);
  emit("search", q);

  if (searchType.value === "music") {
    router.push(`/search?type=music&q=${encodeURIComponent(q)}&exact=true`);
  } else if (searchType.value === "resource") {
    router.push(`/search?type=resource&q=${encodeURIComponent(q)}&exact=true`);
  } else if (searchType.value === "ai") {
    router.push(`/search?type=ai&q=${encodeURIComponent(q)}`);
  }

  isInputFocused.value = false;
  showSuggestions.value = false;
};

const handleKeydown = (e: KeyboardEvent) => {
  // 避免回车确认拼音时误触发搜索提交
  if (e.key === "Enter" && !e.isComposing) {
    handleSearch();
  }
};

const clearInput = () => {
  searchQuery.value = "";
};

const handleSuggestionSelect = (word: string) => {
  searchQuery.value = word;
  handleSearch(word);
};

const placeholderText = computed(() => {
  // SSR 与移动端首帧也给出可读占位，避免出现空输入框
  if (!isMounted.value) return "搜你想要的网盘资源";
  if (searchType.value === "music") return "搜你想要的音乐";
  if (searchType.value === "resource") return "搜你想要的网盘资源";
  if (searchType.value === "ai") return "和 AI 聊聊你想找什么...";
  return "搜你想要的网盘资源";
});

const searchTypes: {
  type: "resource" | "music" | "ai";
  tab: string;
  icon: typeof FolderOpen;
  title: string;
}[] = [
  { type: "resource", tab: "搜资源", icon: FolderOpen, title: "搜索网盘资源" },
  { type: "music", tab: "搜音乐", icon: Music, title: "搜索音乐" },
  { type: "ai", tab: "AI 搜索", icon: Sparkles, title: "AI 搜索" },
];

onActivated(() => {
  searchQuery.value = "";
});

defineExpose({
  handleSearch,
});
</script>

<template>
  <div class="nautical-search w-full max-w-[44rem] mx-auto">
    <div
      class="nautical-search-card"
      :class="{ 'is-focused': isInputFocused }"
      @click.stop="getNativeInput()?.focus()"
    >
      <div class="search-tabs" role="group" aria-label="搜索类型">
        <button
          v-for="item in searchTypes"
          :key="item.type"
          type="button"
          class="search-tab"
          :class="{ active: searchType === item.type }"
          :aria-pressed="searchType === item.type"
          @click.stop="searchType = item.type"
        >
          <component :is="item.icon" class="size-3.5" />
          <span>{{ item.tab }}</span>
        </button>
      </div>

      <div class="search-line">
        <Search class="search-line-icon size-4" aria-hidden="true" />
        <UInput
          ref="searchInput"
          v-model="searchQuery"
          :maxlength="MAX_KEYWORD_LENGTH"
          type="text"
          :placeholder="placeholderText"
          variant="none"
          size="xl"
          :ui="{
            root: 'flex-1 w-full',
            base: 'placeholder:text-dimmed text-lg p-0 rounded-none',
          }"
          @keydown="handleKeydown"
          @focus="
            () => {
              isInputFocused = true;
              showSuggestions = true;
            }
          "
          @blur="
            () => {
              isInputFocused = false;
              showSuggestions = false;
            }
          "
          aria-label="搜索"
        />

        <UButton
          v-if="searchQuery"
          color="neutral"
          variant="ghost"
          square
          size="sm"
          aria-label="清除"
          @click.stop="clearInput"
        >
          <X class="size-4" />
        </UButton>
      </div>

      <div class="search-foot">
        <span class="search-hint">
          <Compass class="size-3" aria-hidden="true" />
          回车起航 · 最多 {{ MAX_KEYWORD_LENGTH }} 字
        </span>
        <button
          type="button"
          class="search-submit"
          aria-label="搜索"
          @click.stop="handleSearch()"
        >
          <Search class="size-3.5" aria-hidden="true" />
          起航搜索
        </button>
      </div>

      <SearchSuggestions
        :query="searchQuery"
        v-model:visible="showSuggestions"
        @select="handleSuggestionSelect"
      />
    </div>
  </div>
</template>
