<script setup lang="ts">
import { CheckCircle, CircleSlash, Loader2, XCircle } from "@lucide/vue";
import { getStorageTypeFriendFromFilter, type PanFilter } from "#shared/utils";
import { type ISourceItem } from "#shared/type";
import LocalResourceItem from "~/components/LocalResourceItem.vue";

export interface WebSearchResult {
  title: string;
  url: string;
  source: string;
  image?: string;
  type: PanFilter;
}

export interface LocalSearchEntry {
  item: ISourceItem;
  titleHtml: string;
  menuHtml: string;
}

const props = defineProps<{
  keyword: string;
  disabled?: boolean;
  highlightHtml?: (text: string) => string;
  filter?: string;
  localItems?: LocalSearchEntry[];
  localLoading?: boolean;
}>();

const emit = defineEmits<{
  openTree: [{ item: ISourceItem | WebSearchResult; type: "id" | "url" }];
  openModal: [{ item: ISourceItem | WebSearchResult; type: "id" | "url" }];
}>();

const results = ref<WebSearchResult[]>([]);
// 服务端渲染时先按「正在搜索」呈现，避免首屏先闪一下「没有找到」再变加载中
const searching = ref(!props.disabled && Boolean(props.keyword.trim()));
const error = ref("");

const {
  registerItems: registerLocalItems,
  getCheckStatus: getLocalStatus,
  stopPanCheck: stopLocalCheck,
  vPanCheck,
} = usePanCheck({ mode: "ids" });

const {
  registerItems,
  getCheckStatus: getWebStatus,
  stopPanCheck: stopWebCheck,
  vPanCheck: vPanCheckUrl,
} = usePanCheck({ mode: "urls", batchSize: 10 });

const filteredWebResults = computed<WebSearchResult[]>(() => {
  const f = props.filter;
  if (!f || f === "all") return results.value;
  return results.value.filter((item) => item.type === f);
});

const hasResults = computed(
  () =>
    (props.localItems?.length || 0) + filteredWebResults.value.length > 0,
);

let eventSource: EventSource | null = null;

// 流式结果按帧合并落库，避免逐条 push 触发整列表重渲染
let pendingResults: WebSearchResult[] = [];
let pushFrame = 0;

const flushPendingResults = () => {
  pushFrame = 0;
  if (pendingResults.length === 0) return;
  results.value.push(...pendingResults);
  pendingResults = [];
};

const queueResult = (item: WebSearchResult) => {
  pendingResults.push(item);
  if (pushFrame) return;
  pushFrame = requestAnimationFrame(flushPendingResults);
};

const cancelPendingResults = () => {
  if (pushFrame) {
    cancelAnimationFrame(pushFrame);
    pushFrame = 0;
  }
  pendingResults = [];
};

const startWebSearch = () => {
  closeEventSource();
  stopWebCheck();
  cancelPendingResults();

  results.value = [];
  error.value = "";

  if (
    props.disabled ||
    !props.keyword.trim() ||
    typeof EventSource === "undefined"
  ) {
    searching.value = false;
    return;
  }

  searching.value = true;
  const es = new EventSource(
    `/api/other/web_search?title=${encodeURIComponent(props.keyword.trim())}`,
  );
  eventSource = es;

  es.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data);

      if (msg.type === "result" && msg.data) {
        queueResult(msg.data);
        if (["magnet", "guangya", "139"].includes(msg.data.type)) return;
        registerItems([msg.data.url]);
      } else if (msg.type === "done") {
        searching.value = false;
        closeEventSource();
      } else if (msg.type === "error") {
        error.value = msg.message || "获取更多结果失败";
        searching.value = false;
        closeEventSource();
      }
    } catch {
      // 忽略无法解析的 JSON 数据
    }
  };

  es.onerror = () => {
    searching.value = false;
    closeEventSource();
  };
};

const closeEventSource = () => {
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
};

const stopWebSearch = () => {
  closeEventSource();
  stopWebCheck();
  cancelPendingResults();
  searching.value = false;
};

watch(
  () => props.localItems,
  (items) => {
    if (!import.meta.client) return;
    stopLocalCheck();
    if (!items?.length) return;
    const ids = items
      .map((entry) => entry.item)
      .filter(({ type }) => !["magnet", "guangya", "139"].includes(type))
      .map((item) => item.id);
    registerLocalItems(ids);
  },
  { immediate: true },
);

watch(
  () => props.keyword,
  () => {
    if (import.meta.client) {
      startWebSearch();
    }
  },
);

watch(
  () => props.disabled,
  (val) => {
    if (val) stopWebSearch();
    else startWebSearch();
  },
);

onMounted(() => {
  if (import.meta.client) {
    startWebSearch();
  }
});

onBeforeUnmount(() => {
  stopWebSearch();
  stopLocalCheck();
});
</script>

<template>
  <div class="flex flex-col gap-2">
    <LocalResourceItem
      v-for="entry in localItems"
      :key="entry.item.id"
      v-pan-check="entry.item.id"
      :item="entry.item"
      :check-status="getLocalStatus(entry.item.id)"
      :highlight-html="entry.titleHtml"
      :highlight-menu="entry.menuHtml"
      @open-tree="emit('openTree', { item: entry.item, type: 'id' })"
      @open-modal="emit('openModal', { item: entry.item, type: 'id' })"
    />

    <UCard
      as="article"
      v-for="item in filteredWebResults"
      :key="item.url"
      v-pan-check-url="item.url"
      v-memo="[item.url, getWebStatus(item.url)]"
      class="relative"
      :ui="{ body: 'sm:p-3 p-2' }"
    >
      <div
        v-if="getWebStatus(item.url) === 'invalid'"
        class="absolute inset-0 bg-error/8 pointer-events-none"
      />
      <div class="flex-1 min-w-0 flex gap-2 flex-col">
        <span
          v-if="props.highlightHtml"
          class="min-w-0 break-all"
          v-html="props.highlightHtml(item.title)"
        ></span>
        <span v-else class="min-w-0 break-all">{{ item.title }}</span>
        <div class="flex gap-2">
          <div
            class="bg-elevated px-2 py-1 rounded-sm text-sm self-start flex items-center"
          >
            <div
              v-if="item.type !== 'other'"
              :class="`icon-${item.type} size-4 mr-1`"
            ></div>
            {{ getStorageTypeFriendFromFilter(item.type) }}
          </div>
          <ClientOnly>
            <div
              v-if="getWebStatus(item.url) === 'valid'"
              class="bg-success text-inverted px-2 py-1 rounded-sm text-sm self-start flex items-center"
            >
              <CheckCircle class="size-4 text-white shrink-0 mr-1" />链接有效
            </div>
            <div
              v-else-if="getWebStatus(item.url) === 'invalid'"
              class="bg-error text-inverted px-2 py-1 rounded-sm text-sm self-start flex items-center"
            >
              <XCircle class="size-4 text-white shrink-0 mr-1" />可能失效
            </div>
            <div
              v-else-if="getWebStatus(item.url) === 'checking'"
              class="bg-elevated px-2 py-1 rounded-sm text-sm self-start flex items-center"
            >
              <Loader2 class="size-4 animate-spin shrink-0 mr-1" />正在检测
            </div>
          </ClientOnly>
        </div>

        <USeparator :ui="{ border: 'border-muted' }" />
        <div class="flex items-center gap-2 max-sm:flex-row-reverse">
          <UButton
            variant="solid"
            @click.stop="emit('openModal', { item, type: 'url' })"
            icon="i-lucide-download"
            :ui="{ leadingIcon: 'size-4' }"
            >获取链接</UButton
          >
          <UButton
            v-if="
              ['quark', 'baidu', 'uc', 'xunlei', 'guangya', '139'].includes(
                item.type,
              )
            "
            variant="outline"
            @click.stop="emit('openTree', { item, type: 'url' })"
            icon="i-lucide-folder"
            :ui="{ leadingIcon: 'size-4' }"
            >目录</UButton
          >
        </div>
      </div>
    </UCard>

    <div
      v-if="searching && hasResults"
      class="flex items-center justify-center gap-2 py-3 text-sm text-muted"
    >
      <Loader2 class="size-4 animate-spin" />
      正在搜索更多结果…
    </div>

    <div
      v-if="(localLoading || searching) && !hasResults"
      class="flex items-center justify-center gap-2 py-16 text-sm text-muted"
    >
      <Loader2 class="size-5 animate-spin" />
      正在搜索…
    </div>

    <div
      v-else-if="error && !hasResults"
      class="text-center py-16 text-sm text-error"
    >
      {{ error }}
    </div>

    <div
      v-else-if="!localLoading && !searching && !hasResults && !error"
      class="text-center py-20"
    >
      <div
        class="size-20 bg-elevated rounded-full flex items-center justify-center mx-auto mb-4"
        aria-hidden="true"
      >
        <CircleSlash />
      </div>
      <p class="text-muted">没有找到相关资源</p>
    </div>
  </div>
</template>
