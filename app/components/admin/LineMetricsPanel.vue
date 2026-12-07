<script setup lang="ts">
import { ref, computed, onMounted, watch } from "vue";
import { get } from "~/utils/request";

interface ProviderOption {
  key: string;
  label: string;
}

const props = defineProps<{
  providers?: ProviderOption[];
}>();

interface MetricBucket {
  start: number;
  total: number;
  success: number;
}

interface LineMetric {
  id: string;
  name: string;
  type: string;
  status: number;
  total: number;
  success: number;
  failed: number;
  successRate: number | null;
  avgDurationMs: number | null;
  avgResultCount: number | null;
  buckets: MetricBucket[];
  lastError: { message: string; at: string } | null;
}

interface HourPoint {
  start: number;
  total: number;
  success: number;
  failed: number;
}

interface ChartHover {
  kind: "global" | "line";
  lineName?: string;
  start: number;
  total: number;
  success: number;
  x: number;
  y: number;
}

const TIME_ZONE = "Asia/Shanghai";
const TOOLTIP_HALF_WIDTH = 130;

const metrics = ref<LineMetric[]>([]);
const metricsLoading = ref(false);
const metricRange = ref("24");
const generatedAt = ref<string | null>(null);

const loadMetrics = async () => {
  metricsLoading.value = true;
  try {
    const data = await get(
      `/api/admin/apiList/metrics?hours=${metricRange.value}`,
    );
    metrics.value = Array.isArray(data?.data) ? data.data : [];
    generatedAt.value =
      typeof data?.generatedAt === "string" ? data.generatedAt : null;
  } catch {
    metrics.value = [];
    generatedAt.value = null;
  } finally {
    metricsLoading.value = false;
  }
};

const fmtNumber = (value: number) => value.toLocaleString("zh-CN");

const fmtRate = (value: number | null) => {
  if (value === null) return "—";
  if (value > 0 && value < 0.1) return "<0.1%";
  return `${value.toFixed(1)}%`;
};

const formatHour = (start: number) =>
  new Date(start).toLocaleString("zh-CN", {
    timeZone: TIME_ZONE,
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

const rateClass = (rate: number | null) => {
  if (rate === null) return "text-muted";
  if (rate >= 95) return "text-success";
  if (rate >= 80) return "text-warning";
  return "text-error";
};

const metricRangeLabel = computed(() =>
  metricRange.value === "168" ? "近 7 天" : "近 24 小时",
);

const dataUpdatedAt = computed(() =>
  generatedAt.value
    ? new Date(generatedAt.value).toLocaleString("zh-CN", {
        timeZone: TIME_ZONE,
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : "—",
);

const totals = computed(() => {
  const total = metrics.value.reduce((sum, line) => sum + line.total, 0);
  const success = metrics.value.reduce((sum, line) => sum + line.success, 0);
  const weightedDuration = metrics.value.reduce(
    (sum, line) => sum + (line.avgDurationMs ?? 0) * line.total,
    0,
  );
  return {
    total,
    success,
    failed: total - success,
    rate: total ? (success / total) * 100 : null,
    avgDurationMs: total ? Math.round(weightedDuration / total) : null,
    activeLines: metrics.value.filter((line) => line.total > 0).length,
    failingLines: metrics.value.filter(
      (line) => line.total > 0 && (line.successRate ?? 100) < 80,
    ).length,
  };
});

const hourly = computed<HourPoint[]>(() => {
  const first = metrics.value[0];
  if (!first) return [];
  return first.buckets.map((bucket, index) => {
    let total = 0;
    let success = 0;
    for (const line of metrics.value) {
      const point = line.buckets[index];
      if (!point) continue;
      total += point.total;
      success += point.success;
    }
    return { start: bucket.start, total, success, failed: total - success };
  });
});

const hourlyPeak = computed(() =>
  Math.max(1, ...hourly.value.map((point) => point.total)),
);

const barTotalHeight = (point: HourPoint) =>
  point.total ? Math.max(3, (point.total / hourlyPeak.value) * 100) : 0;

const barSegmentHeight = (point: HourPoint, value: number) =>
  point.total ? (value / point.total) * barTotalHeight(point) : 0;

const axisLabels = computed(() => {
  const points = hourly.value;
  if (!points.length) return [];
  return [
    points[0]!,
    points[Math.floor((points.length - 1) / 2)]!,
    points[points.length - 1]!,
  ].map((point) => formatHour(point.start));
});

const bucketPeak = (line: LineMetric) =>
  Math.max(1, ...line.buckets.map((bucket) => bucket.total));

const bucketBarHeight = (line: LineMetric, bucket: MetricBucket) => {
  if (!bucket.total) return 4;
  return Math.max(8, (bucket.total / bucketPeak(line)) * 100);
};

const bucketColor = (bucket: MetricBucket) => {
  if (!bucket.total) return "var(--ui-text-muted)";
  const rate = bucket.success / bucket.total;
  if (rate >= 0.95) return "var(--ui-success)";
  if (rate >= 0.8) return "var(--ui-warning)";
  return "var(--ui-error)";
};

const chartHover = ref<ChartHover | null>(null);

const setHover = (
  payload: Omit<ChartHover, "x" | "y">,
  event: MouseEvent,
) => {
  const x = Math.min(
    Math.max(event.clientX, TOOLTIP_HALF_WIDTH),
    window.innerWidth - TOOLTIP_HALF_WIDTH,
  );
  chartHover.value = { ...payload, x, y: event.clientY };
};

const hoverGlobalPoint = (point: HourPoint, event: MouseEvent) =>
  setHover(
    {
      kind: "global",
      start: point.start,
      total: point.total,
      success: point.success,
    },
    event,
  );

const hoverLineBucket = (
  line: LineMetric,
  bucket: MetricBucket,
  event: MouseEvent,
) =>
  setHover(
    {
      kind: "line",
      lineName: line.name,
      start: bucket.start,
      total: bucket.total,
      success: bucket.success,
    },
    event,
  );

const clearHover = () => {
  chartHover.value = null;
};

const hoveredPoint = computed(() => {
  const hover = chartHover.value;
  if (!hover) return null;
  return {
    ...hover,
    failed: hover.total - hover.success,
    rate: hover.total ? (hover.success / hover.total) * 100 : null,
  };
});

const typeLabel = (type: string) =>
  props.providers?.find((provider) => provider.key === type)?.label || type;

const escapeCsv = (value: string) => `"${value.replace(/"/g, '""')}"`;

const exportCsv = () => {
  const rows: string[][] = [
    ["线路", "类型", "时间", "调用次数", "成功", "失败", "成功率(%)"],
  ];
  for (const line of metrics.value) {
    for (const bucket of line.buckets) {
      if (!bucket.total) continue;
      rows.push([
        line.name,
        typeLabel(line.type),
        formatHour(bucket.start),
        String(bucket.total),
        String(bucket.success),
        String(bucket.total - bucket.success),
        ((bucket.success / bucket.total) * 100).toFixed(1),
      ]);
    }
  }
  if (rows.length === 1) return;
  const csv = rows.map((row) => row.map(escapeCsv).join(",")).join("\r\n");
  const blob = new Blob(["﻿" + csv], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `line-metrics-${metricRange.value}h-${Date.now()}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
};

watch(metricRange, () => {
  void loadMetrics();
});

onMounted(() => {
  void loadMetrics();
});
</script>

<template>
  <UCard class="mb-4" :ui="{ body: 'p-4 sm:p-5' }">
    <div class="flex flex-wrap items-start justify-between gap-3 mb-4">
      <div class="min-w-0">
        <div class="flex items-center gap-2">
          <h3 class="font-medium">线路可用性</h3>
          <UBadge
            v-if="totals.failingLines"
            color="error"
            variant="subtle"
            size="sm"
          >
            {{ totals.failingLines }} 条异常
          </UBadge>
        </div>
        <p class="text-xs text-muted mt-0.5 tabular-nums">
          数据截止 {{ dataUpdatedAt }} · UTC+8 · 按小时聚合
        </p>
      </div>
      <div class="flex items-center gap-2 shrink-0">
        <USelect
          v-model="metricRange"
          :items="[
            { label: '近 24 小时', value: '24' },
            { label: '近 7 天', value: '168' },
          ]"
          size="sm"
          class="w-32"
        />
        <UButton
          color="neutral"
          variant="soft"
          size="sm"
          icon="i-lucide-download"
          :disabled="!metrics.length"
          @click="exportCsv"
        >
          导出
        </UButton>
        <UButton
          color="neutral"
          variant="ghost"
          size="sm"
          square
          icon="i-lucide-refresh-cw"
          aria-label="刷新线路统计"
          :loading="metricsLoading"
          @click="loadMetrics"
        />
      </div>
    </div>

    <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
      <div class="rounded border border-default bg-elevated px-3 py-2.5">
        <p class="text-xs text-muted">总调用</p>
        <p class="mt-1 text-xl font-semibold tabular-nums leading-none">
          {{ fmtNumber(totals.total) }}
        </p>
        <p class="mt-1 text-xs text-muted tabular-nums">
          {{ totals.activeLines }} / {{ metrics.length }} 条线路有调用
        </p>
      </div>
      <div class="rounded border border-default bg-elevated px-3 py-2.5">
        <p class="text-xs text-muted">整体成功率</p>
        <p
          class="mt-1 text-xl font-semibold tabular-nums leading-none"
          :class="rateClass(totals.rate)"
        >
          {{ fmtRate(totals.rate) }}
        </p>
        <p class="mt-1 text-xs text-muted tabular-nums">
          成功 {{ fmtNumber(totals.success) }} · 失败
          {{ fmtNumber(totals.failed) }}
        </p>
      </div>
      <div class="rounded border border-default bg-elevated px-3 py-2.5">
        <p class="text-xs text-muted">平均延迟</p>
        <p class="mt-1 text-xl font-semibold tabular-nums leading-none">
          {{
            totals.avgDurationMs === null
              ? "—"
              : fmtNumber(totals.avgDurationMs)
          }}
        </p>
        <p class="mt-1 text-xs text-muted">毫秒 · 按调用量加权</p>
      </div>
      <div class="rounded border border-default bg-elevated px-3 py-2.5">
        <p class="text-xs text-muted">异常线路</p>
        <p
          class="mt-1 text-xl font-semibold tabular-nums leading-none"
          :class="totals.failingLines ? 'text-error' : ''"
        >
          {{ totals.failingLines }}
        </p>
        <p class="mt-1 text-xs text-muted">成功率低于 80%</p>
      </div>
    </div>

    <div class="mb-5">
      <div class="flex items-center justify-between gap-3 mb-2">
        <div class="flex items-baseline gap-2 min-w-0">
          <span class="text-sm font-medium">全局调用走势</span>
          <span class="text-xs text-muted truncate"
            >{{ metricRangeLabel }} · 每小时</span
          >
        </div>
        <div class="flex items-center gap-3 text-xs text-muted shrink-0">
          <span class="flex items-center gap-1">
            <span class="size-2 rounded-full bg-success"></span>成功
          </span>
          <span class="flex items-center gap-1">
            <span class="size-2 rounded-full bg-error"></span>失败
          </span>
        </div>
      </div>

      <div
        v-if="metricsLoading && !metrics.length"
        class="h-32 flex items-center justify-center rounded border border-default bg-elevated text-muted"
      >
        <UIcon name="i-lucide-loader-2" class="size-5 animate-spin" />
      </div>
      <div
        v-else-if="!hourly.length"
        class="h-32 flex items-center justify-center rounded border border-default bg-elevated text-sm text-muted"
      >
        暂无调用数据
      </div>
      <template v-else>
        <div
          class="flex items-end gap-px h-32 px-1 pt-1.5 rounded border border-default bg-elevated"
          @mouseleave="clearHover"
        >
          <div
            v-for="(point, index) in hourly"
            :key="index"
            class="group relative flex-1 min-w-0 h-full flex flex-col justify-end"
            @mouseenter="hoverGlobalPoint(point, $event)"
            @mousemove="hoverGlobalPoint(point, $event)"
          >
            <span
              class="pointer-events-none absolute inset-0 bg-primary/10 opacity-0 group-hover:opacity-100"
            ></span>
            <div
              v-if="point.failed"
              class="relative w-full rounded-t-[2px] bg-error/90"
              :style="{ height: `${barSegmentHeight(point, point.failed)}%` }"
            ></div>
            <div
              v-if="point.success"
              class="relative w-full bg-success/90"
              :class="point.failed ? '' : 'rounded-t-[2px]'"
              :style="{ height: `${barSegmentHeight(point, point.success)}%` }"
            ></div>
            <div
              v-if="!point.total"
              class="relative w-full h-0.5 bg-muted"
            ></div>
          </div>
        </div>
        <div
          class="flex justify-between text-[11px] text-muted tabular-nums mt-1"
        >
          <span>{{ axisLabels[0] }}</span>
          <span>{{ axisLabels[1] }}</span>
          <span>{{ axisLabels[2] }}</span>
        </div>
      </template>
    </div>

    <div
      v-if="!metrics.length && !metricsLoading"
      class="py-8 text-center text-sm text-muted"
    >
      暂无线路数据
    </div>
    <div v-else class="grid gap-3 md:grid-cols-2">
      <div
        v-for="line in metrics"
        :key="line.id"
        class="min-w-0 rounded border border-default px-3 py-2.5"
      >
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 min-w-0">
            <span class="text-sm truncate">{{ line.name }}</span>
            <UBadge
              v-if="line.status !== 1"
              color="neutral"
              variant="subtle"
              size="sm"
              >停用</UBadge
            >
            <UIcon
              v-if="line.lastError"
              name="i-lucide-triangle-alert"
              class="size-3.5 shrink-0 text-error"
              :title="line.lastError.message"
            />
          </div>
          <span
            class="text-sm tabular-nums shrink-0"
            :class="rateClass(line.successRate)"
          >
            {{ fmtRate(line.successRate) }}
          </span>
        </div>
        <div class="flex items-end gap-px h-7 mt-2" @mouseleave="clearHover">
          <div
            v-for="(bucket, index) in line.buckets"
            :key="index"
            class="group relative flex-1 min-w-0 h-full flex items-end"
            @mouseenter="hoverLineBucket(line, bucket, $event)"
            @mousemove="hoverLineBucket(line, bucket, $event)"
          >
            <span
              class="pointer-events-none absolute inset-0 bg-primary/10 opacity-0 group-hover:opacity-100"
            ></span>
            <div
              class="relative w-full rounded-[1px]"
              :style="{
                height: `${bucketBarHeight(line, bucket)}%`,
                backgroundColor: bucketColor(bucket),
                opacity: bucket.total ? 1 : 0.25,
              }"
            ></div>
          </div>
        </div>
        <div
          class="flex items-center justify-between gap-2 mt-1.5 text-[11px] text-muted tabular-nums"
        >
          <span class="truncate">{{ fmtNumber(line.total) }} 次</span>
          <span class="truncate">
            均 {{ line.avgDurationMs ?? "—" }} ms · 均
            {{ line.avgResultCount ?? "—" }} 条
          </span>
        </div>
      </div>
    </div>
  </UCard>

  <Teleport to="body">
    <div
      v-if="hoveredPoint"
      class="pointer-events-none fixed z-[100] -translate-x-1/2 -translate-y-full"
      :style="{ left: `${hoveredPoint.x}px`, top: `${hoveredPoint.y - 12}px` }"
    >
      <div
        class="bg-inverted text-inverted rounded-md px-3 py-2 text-xs leading-relaxed shadow-lg whitespace-nowrap tabular-nums"
      >
        <p class="font-medium">{{ formatHour(hoveredPoint.start) }}</p>
        <p v-if="hoveredPoint.lineName" class="opacity-70">
          {{ hoveredPoint.lineName }}
        </p>
        <p v-if="!hoveredPoint.total" class="opacity-70 mt-1">无调用</p>
        <div v-else class="mt-1 min-w-32 space-y-0.5">
          <p class="flex justify-between gap-6">
            <span class="opacity-70">调用</span>
            <span>{{ fmtNumber(hoveredPoint.total) }}</span>
          </p>
          <p class="flex justify-between gap-6">
            <span class="opacity-70">成功</span>
            <span>{{ fmtNumber(hoveredPoint.success) }}</span>
          </p>
          <p class="flex justify-between gap-6">
            <span class="opacity-70">失败</span>
            <span>{{ fmtNumber(hoveredPoint.failed) }}</span>
          </p>
          <p class="flex justify-between gap-6">
            <span class="opacity-70">成功率</span>
            <span>{{ fmtRate(hoveredPoint.rate) }}</span>
          </p>
        </div>
      </div>
    </div>
  </Teleport>
</template>
