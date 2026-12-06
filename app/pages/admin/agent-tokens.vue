<script setup lang="ts">
import { getApiErrorMessage } from "~/utils/apiError";
import { reactive, ref, onMounted } from "vue";
import { get, post } from "~/utils/request";
import { Bot, Loader2 } from "@lucide/vue";
import type { TableColumn } from "@nuxt/ui";

useSeoMeta({
  title: "Agent 授权",
});

interface AgentTokenRow {
  id: string;
  name: string;
  tokenPrefix: string;
  scopes: string[];
  state: "active" | "expired" | "revoked";
  expiresAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  createdBy: string;
  createdAt: string;
}

interface ScopeOption {
  scope: string;
  label: string;
}

const columns: TableColumn<AgentTokenRow>[] = [
  { id: "name", accessorKey: "name", header: "名称" },
  { id: "scopes", header: "作用域" },
  { id: "state", header: "状态" },
  { id: "lastUsedAt", header: "最后使用" },
  { id: "expiresAt", header: "有效期" },
  {
    id: "actions",
    header: "操作",
    meta: { class: { th: "text-center", td: "text-center" } },
  },
];

const toast = useToast();

const tokens = ref<AgentTokenRow[]>([]);
const scopeOptions = ref<ScopeOption[]>([]);
const isLoading = ref(false);

const showCreate = ref(false);
const name = ref("");
const expiresInDays = ref(90);
const selected = reactive<Record<string, boolean>>({});
const error = ref("");

const createdToken = ref("");
const showToken = ref(false);
const copied = ref(false);

const stateLabel: Record<string, string> = {
  active: "生效中",
  expired: "已过期",
  revoked: "已吊销",
};
const stateColor: Record<string, "success" | "neutral" | "error"> = {
  active: "success",
  expired: "neutral",
  revoked: "error",
};

const load = async () => {
  isLoading.value = true;
  try {
    const [list, scopes] = await Promise.all([
      get("/api/admin/agent-tokens"),
      get("/api/admin/agent-tokens/scopes"),
    ]);
    tokens.value = list.data;
    scopeOptions.value = scopes.data;
  } finally {
    isLoading.value = false;
  }
};

onMounted(load);

const openCreate = () => {
  name.value = "";
  expiresInDays.value = 90;
  error.value = "";
  for (const key of Object.keys(selected)) delete selected[key];
  showCreate.value = true;
};

const createToken = async () => {
  const scopes = Object.keys(selected).filter((key) => selected[key]);
  if (!name.value.trim()) {
    error.value = "令牌名称不能为空";
    return;
  }
  if (scopes.length === 0) {
    error.value = "请至少选择一个作用域";
    return;
  }

  try {
    const data = await post("/api/admin/agent-tokens", {
      name: name.value.trim(),
      scopes,
      expiresInDays: Number(expiresInDays.value),
    });
    showCreate.value = false;
    createdToken.value = data.token;
    copied.value = false;
    showToken.value = true;
    await load();
  } catch (e: any) {
    error.value = getApiErrorMessage(e, "创建失败");
  }
};

const copyToken = async () => {
  try {
    await navigator.clipboard.writeText(createdToken.value);
    copied.value = true;
  } catch {
    toast.add({ title: "复制失败，请手动选择复制", icon: "i-lucide-x", color: "error" });
  }
};

const revoke = async (row: AgentTokenRow) => {
  if (row.state === "revoked") return;
  if (!confirm(`确定吊销「${row.name}」吗？吊销后立即生效且不可恢复。`)) return;

  try {
    await post(`/api/admin/agent-tokens/${row.id}/revoke`, {});
    await load();
  } catch (e: any) {
    toast.add({
      title: getApiErrorMessage(e, "吊销失败"),
      icon: "i-lucide-x",
      color: "error",
    });
  }
};

const formatTime = (value: string | null) =>
  value ? new Date(value).toLocaleString("zh-CN") : "—";
</script>

<template>
  <div class="flex items-center justify-between mb-6">
    <h2 class="text-lg font-medium">Agent 令牌</h2>
    <UButton color="primary" icon="i-lucide-plus" @click="openCreate">
      签发令牌
    </UButton>
  </div>

  <UCard :ui="{ body: 'p-0 sm:p-0' }">
    <UTable
      @hover="() => {}"
      :data="tokens"
      :columns="columns"
      :get-row-id="(row: AgentTokenRow) => row.id"
      :loading="isLoading"
    >
      <template #name-cell="{ row }">
        <div class="flex items-center gap-3">
          <div class="size-10 bg-elevated rounded-full flex items-center justify-center">
            <Bot class="w-5 h-5 text-muted" />
          </div>
          <div>
            <div>{{ row.original.name }}</div>
            <div class="text-xs text-muted">token_{{ row.original.tokenPrefix }}…</div>
          </div>
        </div>
      </template>
      <template #scopes-cell="{ row }">
        <div class="flex flex-wrap gap-1 max-w-md">
          <UBadge
            v-for="scope in row.original.scopes"
            :key="scope"
            color="neutral"
            variant="soft"
            size="sm"
          >
            {{ scope }}
          </UBadge>
        </div>
      </template>
      <template #state-cell="{ row }">
        <UBadge :color="stateColor[row.original.state]" variant="soft" size="sm">
          {{ stateLabel[row.original.state] }}
        </UBadge>
      </template>
      <template #lastUsedAt-cell="{ row }">
        <span class="text-color-400">{{ formatTime(row.original.lastUsedAt) }}</span>
      </template>
      <template #expiresAt-cell="{ row }">
        <span class="text-color-400">{{ formatTime(row.original.expiresAt) }}</span>
      </template>
      <template #actions-cell="{ row }">
        <UButton
          color="error"
          variant="ghost"
          size="sm"
          :disabled="row.original.state === 'revoked'"
          @click="revoke(row.original)"
        >
          吊销
        </UButton>
      </template>
      <template #empty>
        <div v-if="isLoading" class="flex flex-col items-center gap-2 py-8">
          <Loader2 class="w-6 h-6 text-primary-500 animate-spin" />
          <p class="text-muted text-sm mt-2">加载中...</p>
        </div>
        <p v-else class="text-center text-muted py-12">尚未签发任何 Agent 令牌</p>
      </template>
    </UTable>
  </UCard>

  <UModal
    :open="showCreate"
    title="签发 Agent 令牌"
    :dismissible="false"
    :ui="{ footer: 'justify-end' }"
    @update:open="(v) => { if (!v) showCreate = false; }"
  >
    <template #body>
      <UAlert v-if="error" color="error" variant="soft" :title="error" class="mb-4" />

      <div class="space-y-4">
        <div>
          <label class="block text-color-400 text-sm mb-2" for="token-name">名称 *</label>
          <UInput
            id="token-name"
            v-model="name"
            type="text"
            placeholder="如：运维助手"
            class="w-full"
          />
        </div>

        <div>
          <label class="block text-color-400 text-sm mb-2" for="token-days">有效期（天）</label>
          <UInput
            id="token-days"
            v-model.number="expiresInDays"
            type="number"
            :min="1"
            :max="365"
            class="w-full"
          />
        </div>

        <div>
          <div class="text-color-400 text-sm mb-2">作用域 *</div>
          <div class="grid gap-2 sm:grid-cols-2">
            <label
              v-for="item in scopeOptions"
              :key="item.scope"
              class="flex items-start gap-2 rounded-md border border-default p-2 cursor-pointer"
            >
              <UCheckbox v-model="selected[item.scope]" />
              <span>
                <span class="block text-sm font-mono">{{ item.scope }}</span>
                <span class="block text-xs text-muted">{{ item.label }}</span>
              </span>
            </label>
          </div>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex gap-4">
        <UButton color="neutral" variant="soft" @click="showCreate = false">取消</UButton>
        <UButton color="primary" @click="createToken">签发</UButton>
      </div>
    </template>
  </UModal>

  <UModal
    :open="showToken"
    title="令牌已生成"
    :dismissible="false"
    :ui="{ footer: 'justify-end' }"
    @update:open="(v) => { if (!v) showToken = false; }"
  >
    <template #body>
      <UAlert
        color="warning"
        variant="soft"
        title="令牌只显示这一次，关闭后无法再次查看。"
        class="mb-4"
      />
      <div class="rounded-md bg-elevated p-3 break-all font-mono text-sm select-all">
        {{ createdToken }}
      </div>
      <UButton class="mt-4" color="primary" variant="soft" icon="i-lucide-copy" @click="copyToken">
        {{ copied ? "已复制" : "复制令牌" }}
      </UButton>
    </template>

    <template #footer>
      <UButton color="primary" @click="showToken = false">我已保存</UButton>
    </template>
  </UModal>
</template>
