<script setup lang="ts">
import { getApiErrorMessage } from "~/utils/apiError";
import { computed, reactive, ref, onMounted } from "vue";
import { get, patch, post } from "~/utils/request";
import { Building2, KeyRound, Loader2 } from "@lucide/vue";
import type { TableColumn } from "@nuxt/ui";

useSeoMeta({
  title: "租户 API",
});

interface ApiKeyRow {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  dailyQuota: number;
  rateLimit: number;
  expiresAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  createdBy: string;
  createdAt: string;
  state: "active" | "expired" | "revoked";
}

interface TenantRow {
  id: string;
  name: string;
  contact: string;
  status: number;
  note: string;
  createdAt: string;
  updatedAt: string | null;
  keys: ApiKeyRow[];
}

interface ScopeOption {
  scope: string;
  label: string;
}

const tenantColumns: TableColumn<TenantRow>[] = [
  { id: "name", header: "租户" },
  { id: "status", header: "状态" },
  { id: "keys", header: "Key" },
  { id: "createdAt", header: "创建时间" },
  {
    id: "actions",
    header: "操作",
    meta: { class: { th: "text-center", td: "text-center" } },
  },
];

const keyColumns: TableColumn<ApiKeyRow>[] = [
  { id: "name", header: "名称" },
  { id: "scopes", header: "作用域" },
  { id: "state", header: "状态" },
  { id: "lastUsedAt", header: "最后使用" },
  { id: "quota", header: "配额" },
  {
    id: "actions",
    header: "操作",
    meta: { class: { th: "text-center", td: "text-center" } },
  },
];

const toast = useToast();

const tenants = ref<TenantRow[]>([]);
const scopeOptions = ref<ScopeOption[]>([]);
const isLoading = ref(false);

const showTenant = ref(false);
const tenantForm = reactive({ name: "", contact: "", note: "" });
const tenantError = ref("");

const activeTenantId = ref("");
const activeTenant = computed(
  () => tenants.value.find((item) => item.id === activeTenantId.value) || null,
);
const showKeys = ref(false);

const keyForm = reactive({
  name: "",
  scopes: [] as string[],
  dailyQuota: 2000,
  rateLimit: 120,
  expiresInDays: 365,
});
const keyError = ref("");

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
      get("/api/admin/api-tenants"),
      get("/api/admin/api-tenants/scopes"),
    ]);
    tenants.value = list.data;
    scopeOptions.value = scopes.data;
  } finally {
    isLoading.value = false;
  }
};

onMounted(load);

const openTenant = () => {
  tenantForm.name = "";
  tenantForm.contact = "";
  tenantForm.note = "";
  tenantError.value = "";
  showTenant.value = true;
};

const createTenant = async () => {
  if (!tenantForm.name.trim()) {
    tenantError.value = "租户名称不能为空";
    return;
  }
  try {
    await post("/api/admin/api-tenants", {
      name: tenantForm.name.trim(),
      contact: tenantForm.contact.trim(),
      note: tenantForm.note.trim(),
    });
    showTenant.value = false;
    await load();
  } catch (e: any) {
    tenantError.value = getApiErrorMessage(e, "创建失败");
  }
};

const toggleTenant = async (row: TenantRow) => {
  const next = row.status === 1 ? 0 : 1;
  const action = next === 1 ? "启用" : "停用";
  if (!confirm(`确定${action}「${row.name}」吗？`)) return;
  try {
    await patch(`/api/admin/api-tenants/${row.id}`, { status: next });
    await load();
  } catch (e: any) {
    toast.add({
      title: getApiErrorMessage(e, `${action}失败`),
      icon: "i-lucide-x",
      color: "error",
    });
  }
};

const openKeys = (row: TenantRow) => {
  activeTenantId.value = row.id;
  keyError.value = "";
  keyForm.name = "";
  keyForm.scopes = scopeOptions.value.map((item) => item.scope);
  keyForm.dailyQuota = 2000;
  keyForm.rateLimit = 120;
  keyForm.expiresInDays = 365;
  showKeys.value = true;
};

const toggleScope = (scope: string) => {
  keyForm.scopes = keyForm.scopes.includes(scope)
    ? keyForm.scopes.filter((item) => item !== scope)
    : [...keyForm.scopes, scope];
};

const createKey = async () => {
  if (!activeTenant.value) return;
  if (!keyForm.name.trim()) {
    keyError.value = "Key 名称不能为空";
    return;
  }
  if (keyForm.scopes.length === 0) {
    keyError.value = "请至少选择一个作用域";
    return;
  }
  try {
    const data = await post(
      `/api/admin/api-tenants/${activeTenant.value.id}/keys`,
      {
        name: keyForm.name.trim(),
        scopes: keyForm.scopes,
        dailyQuota: Number(keyForm.dailyQuota),
        rateLimit: Number(keyForm.rateLimit),
        expiresInDays: Number(keyForm.expiresInDays),
      },
    );
    createdToken.value = data.token;
    copied.value = false;
    showKeys.value = false;
    showToken.value = true;
    await load();
  } catch (e: any) {
    keyError.value = getApiErrorMessage(e, "签发失败");
  }
};

const revokeKey = async (row: ApiKeyRow) => {
  if (row.state === "revoked") return;
  if (!confirm(`确定吊销「${row.name}」吗？吊销后立即生效且不可恢复。`)) return;
  try {
    await post(`/api/admin/api-tenants/keys/${row.id}/revoke`, {});
    await load();
  } catch (e: any) {
    toast.add({
      title: getApiErrorMessage(e, "吊销失败"),
      icon: "i-lucide-x",
      color: "error",
    });
  }
};

const copyToken = async () => {
  try {
    await navigator.clipboard.writeText(createdToken.value);
    copied.value = true;
  } catch {
    toast.add({
      title: "复制失败，请手动选择复制",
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
    <h2 class="text-lg font-medium">租户 API</h2>
    <UButton color="primary" icon="i-lucide-plus" @click="openTenant">
      新建租户
    </UButton>
  </div>

  <UCard :ui="{ body: 'p-0 sm:p-0' }">
    <UTable
      @hover="() => {}"
      :data="tenants"
      :columns="tenantColumns"
      :get-row-id="(row: TenantRow) => row.id"
      :loading="isLoading"
    >
      <template #name-cell="{ row }">
        <div class="flex items-center gap-3">
          <div class="size-10 bg-elevated rounded-full flex items-center justify-center">
            <Building2 class="w-5 h-5 text-muted" />
          </div>
          <div>
            <div>{{ row.original.name }}</div>
            <div class="text-xs text-muted">{{ row.original.contact || "未填写联系人" }}</div>
          </div>
        </div>
      </template>
      <template #status-cell="{ row }">
        <UBadge :color="row.original.status === 1 ? 'success' : 'neutral'" variant="soft" size="sm">
          {{ row.original.status === 1 ? "启用中" : "已停用" }}
        </UBadge>
      </template>
      <template #keys-cell="{ row }">
        <div class="flex items-center gap-2">
          <KeyRound class="w-4 h-4 text-muted" />
          <span>{{ row.original.keys.length }}</span>
        </div>
      </template>
      <template #createdAt-cell="{ row }">
        <span class="text-color-400">{{ formatTime(row.original.createdAt) }}</span>
      </template>
      <template #actions-cell="{ row }">
        <div class="flex justify-center gap-2">
          <UButton color="primary" variant="soft" size="sm" @click="openKeys(row.original)">
            Key 管理
          </UButton>
          <UButton
            :color="row.original.status === 1 ? 'error' : 'success'"
            variant="ghost"
            size="sm"
            @click="toggleTenant(row.original)"
          >
            {{ row.original.status === 1 ? "停用" : "启用" }}
          </UButton>
        </div>
      </template>
      <template #empty>
        <div v-if="isLoading" class="flex flex-col items-center gap-2 py-8">
          <Loader2 class="w-6 h-6 text-primary-500 animate-spin" />
          <p class="text-muted text-sm mt-2">加载中...</p>
        </div>
        <p v-else class="text-center text-muted py-12">尚未创建任何租户</p>
      </template>
    </UTable>
  </UCard>

  <UModal
    :open="showTenant"
    title="新建租户"
    :dismissible="false"
    :ui="{ footer: 'justify-end' }"
    @update:open="(v) => { if (!v) showTenant = false; }"
  >
    <template #body>
      <UAlert v-if="tenantError" color="error" variant="soft" :title="tenantError" class="mb-4" />
      <div class="space-y-4">
        <div>
          <label class="block text-color-400 text-sm mb-2" for="tenant-name">名称 *</label>
          <UInput id="tenant-name" v-model="tenantForm.name" class="w-full" placeholder="如：示例科技" />
        </div>
        <div>
          <label class="block text-color-400 text-sm mb-2" for="tenant-contact">联系人</label>
          <UInput id="tenant-contact" v-model="tenantForm.contact" class="w-full" placeholder="姓名 / 邮箱 / Telegram" />
        </div>
        <div>
          <label class="block text-color-400 text-sm mb-2" for="tenant-note">备注</label>
          <UTextarea id="tenant-note" v-model="tenantForm.note" class="w-full" :rows="3" />
        </div>
      </div>
    </template>
    <template #footer>
      <div class="flex gap-4">
        <UButton color="neutral" variant="soft" @click="showTenant = false">取消</UButton>
        <UButton color="primary" @click="createTenant">创建</UButton>
      </div>
    </template>
  </UModal>

  <UModal
    :open="showKeys"
    :title="activeTenant ? `${activeTenant.name} · API Key` : 'API Key'"
    :dismissible="false"
    :ui="{ footer: 'justify-end', body: 'sm:max-h-[70vh] overflow-y-auto' }"
    @update:open="(v) => { if (!v) showKeys = false; }"
  >
    <template #body>
      <UAlert v-if="keyError" color="error" variant="soft" :title="keyError" class="mb-4" />

      <div class="mb-6 rounded-lg border border-default p-4 space-y-4">
        <div class="text-sm font-medium">签发新 Key</div>
        <div class="grid gap-4 sm:grid-cols-2">
          <div>
            <label class="block text-color-400 text-sm mb-2" for="key-name">名称 *</label>
            <UInput id="key-name" v-model="keyForm.name" class="w-full" placeholder="如：ALLAPI 生产" />
          </div>
          <div>
            <label class="block text-color-400 text-sm mb-2" for="key-days">有效期（天，0 为永久）</label>
            <UInput id="key-days" v-model.number="keyForm.expiresInDays" type="number" :min="0" :max="3650" class="w-full" />
          </div>
          <div>
            <label class="block text-color-400 text-sm mb-2" for="key-quota">每日配额（0 为不限）</label>
            <UInput id="key-quota" v-model.number="keyForm.dailyQuota" type="number" :min="0" :max="1000000" class="w-full" />
          </div>
          <div>
            <label class="block text-color-400 text-sm mb-2" for="key-rate">每分钟限速（0 为不限）</label>
            <UInput id="key-rate" v-model.number="keyForm.rateLimit" type="number" :min="0" :max="10000" class="w-full" />
          </div>
        </div>
        <div>
          <div class="text-color-400 text-sm mb-2">作用域 *</div>
          <div class="grid gap-2 sm:grid-cols-2">
            <label
              v-for="item in scopeOptions"
              :key="item.scope"
              class="flex items-start gap-2 rounded-md border border-default p-2 cursor-pointer"
            >
              <UCheckbox
                :model-value="keyForm.scopes.includes(item.scope)"
                @update:model-value="toggleScope(item.scope)"
              />
              <span>
                <span class="block text-sm font-mono">{{ item.scope }}</span>
                <span class="block text-xs text-muted">{{ item.label }}</span>
              </span>
            </label>
          </div>
        </div>
        <div class="flex justify-end">
          <UButton color="primary" icon="i-lucide-plus" @click="createKey">签发</UButton>
        </div>
      </div>

      <div class="text-sm font-medium mb-2">已签发 Key</div>
      <UTable
        @hover="() => {}"
        :data="activeTenant?.keys || []"
        :columns="keyColumns"
        :get-row-id="(row: ApiKeyRow) => row.id"
        :loading="isLoading"
      >
        <template #name-cell="{ row }">
          <div>
            <div>{{ row.original.name }}</div>
            <div class="text-xs text-muted font-mono">nsk_{{ row.original.keyPrefix }}…</div>
          </div>
        </template>
        <template #scopes-cell="{ row }">
          <div class="flex flex-wrap gap-1 max-w-md">
            <UBadge v-for="scope in row.original.scopes" :key="scope" color="neutral" variant="soft" size="sm">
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
        <template #quota-cell="{ row }">
          <div class="text-xs text-color-400">
            <div>每日 {{ row.original.dailyQuota || "不限" }}</div>
            <div>每分钟 {{ row.original.rateLimit || "不限" }}</div>
          </div>
        </template>
        <template #actions-cell="{ row }">
          <UButton
            color="error"
            variant="ghost"
            size="sm"
            :disabled="row.original.state === 'revoked'"
            @click="revokeKey(row.original)"
          >
            吊销
          </UButton>
        </template>
        <template #empty>
          <p class="text-center text-muted py-8">尚未签发 Key</p>
        </template>
      </UTable>
    </template>
    <template #footer>
      <UButton color="neutral" variant="soft" @click="showKeys = false">关闭</UButton>
    </template>
  </UModal>

  <UModal
    :open="showToken"
    title="Token 已生成"
    :dismissible="false"
    :ui="{ footer: 'justify-end' }"
    @update:open="(v) => { if (!v) showToken = false; }"
  >
    <template #body>
      <UAlert color="warning" variant="soft" title="Token 只显示这一次，关闭后无法再次查看。" class="mb-4" />
      <div class="rounded-md bg-elevated p-3 break-all font-mono text-sm select-all">
        {{ createdToken }}
      </div>
      <UButton class="mt-4" color="primary" variant="soft" icon="i-lucide-copy" @click="copyToken">
        {{ copied ? "已复制" : "复制 Token" }}
      </UButton>
    </template>
    <template #footer>
      <UButton color="primary" @click="showToken = false">我已保存</UButton>
    </template>
  </UModal>
</template>
