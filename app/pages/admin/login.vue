<script setup lang="ts">
import { getApiErrorMessage } from "~/utils/apiError";
import { ref, computed } from "vue";
import { useRouter, useRoute } from "vue-router";
import { useAuth } from "~/composables/useAuth";
import { post } from "~/utils/request";
import type { FormSubmitEvent, AuthFormField, FormError } from "@nuxt/ui";
import { useStyleTag, useMounted, useStorage } from "@vueuse/core";

const { siteShortTitle } = await useSiteSeo();
const siteName = computed(() => siteShortTitle || "下歌吧");

useSeoMeta({
  title: `登录管理后台`,
});

const router = useRouter();
const route = useRoute();
const { login, isLoggedIn } = useAuth();

// 已登录则跳转
if (isLoggedIn.value) {
  router.replace("/admin");
}

const error = ref("");
const loading = ref(false);

const { load } = useStyleTag(`body{
  overflow: hidden;
}`);
load();

const isMounted = useMounted();

// 记住账号：useStorage 自动同步 localStorage
const rememberChecked = useStorage<boolean>("remember-me", false);
const rememberedUsername = useStorage<string>("remembered-account", "");

const inputUi = {
  base: "h-12 w-full rounded-none border border-[var(--ink-light)] bg-transparent px-3 text-base text-[var(--ink)] placeholder:text-[var(--ink-light)] hover:border-[var(--ink-faded)] focus:border-[var(--vermilion)] focus:ring-0 focus-visible:outline-0",
};

const fields = computed<AuthFormField[]>(() => [
  {
    name: "username",
    type: "text",
    label: "用户名",
    placeholder: "请输入用户名",
    autocomplete: "username",
    // required: true,
    variant: "outline",
    defaultValue: rememberedUsername.value,
    ui: inputUi,
  },
  {
    name: "password",
    type: "password",
    label: "密码",
    placeholder: "请输入密码",
    autocomplete: "password",
    // required: true,
    variant: "outline",
    ui: inputUi,
  },
  {
    name: "remember",
    label: "记住账号",
    type: "checkbox",
    color: "primary",
    defaultValue: rememberChecked.value,
    ui: {
      base: "ring-[var(--ink-light)]",
    },
  },
]);

const validate = (state: any): FormError[] => {
  const errors: FormError[] = [];
  if (!state?.username?.trim()) {
    errors.push({ name: "username", message: "请输入用户名" });
  }
  if (!state?.password?.trim()) {
    errors.push({ name: "password", message: "请输入密码" });
  }
  return errors;
};

const handleSubmit = async (
  payload: FormSubmitEvent<{
    username: string;
    password: string;
    remember: boolean;
  }>,
) => {
  error.value = "";
  loading.value = true;

  try {
    const data = await post("/api/admin/login", {
      username: String(payload.data.username ?? "").trim(),
      password: String(payload.data.password ?? ""),
    });

    // 记住账号：useStorage 响应式写入会自动同步到 localStorage
    if (payload.data.remember) {
      rememberChecked.value = true;
      rememberedUsername.value = String(payload.data.username ?? "").trim();
    } else {
      rememberChecked.value = false;
      rememberedUsername.value = "";
    }

    login(data.username, {
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
      expiresIn: data.expiresIn,
      refreshExpiresIn: data.refreshExpiresIn,
    });
    const redirect = route.query.redirect as string;
    const SAFE_REDIRECT =
      redirect && redirect.startsWith("/") && !redirect.startsWith("//")
        ? redirect
        : "/admin";
    router.push(SAFE_REDIRECT);
  } catch (e: any) {
    error.value = e?.response ? getApiErrorMessage(e, "登录失败") : "网络错误";
  } finally {
    loading.value = false;
  }
};
</script>

<template>
  <div
    class="nautical-auth-page"
    :class="{
      'auth-page-ready': isMounted,
    }"
  >
    <NauticalBackdrop />

    <div class="nautical-auth-card auth-reveal data-reveal-order3">
      <div class="auth-brand">
        <NauticalMark class="brand-mark" />
        <div class="auth-title">
          {{ siteName }}<span class="brand-star">✦</span>
        </div>
        <p class="auth-subtitle">CAPTAIN'S ROOM · 管理后台</p>
        <div class="ornament-rule w-full mt-1" aria-hidden="true">
          <span class="ornament-star">✦</span>
        </div>
      </div>

      <UAuthForm
        :fields="fields"
        :validate="validate"
        :validateOn="['change', 'input']"
        :loading="loading"
        :submit="{
          label: '登 录',
          size: 'xl',
          color: 'primary',
          ui: {
            base: 'mt-3 h-12 w-full rounded-none font-title tracking-[0.22em] auth-reveal data-reveal-order7',
          },
        }"
        :ui="{
          body: 'space-y-4 auth-reveal data-reveal-order5',
          footer: 'text-[var(--ink-faded)] text-xs auth-reveal data-reveal-order7',
          checkbox: 'items-center',
        }"
        @submit="handleSubmit"
      >
        <template #validation>
          <UAlert v-if="error" color="error" variant="soft" :title="error" />
        </template>

        <template #footer>还没有账号？请联系超级管理员</template>
      </UAuthForm>
    </div>
  </div>
</template>

<style scoped>
:deep(form input:-internal-autofill-selected) {
  -webkit-text-fill-color: var(--ui-text-highlighted);
  transition: background-color 50000s ease-in-out;
}
.auth-reveal,
:deep(.auth-reveal) {
  opacity: 0;
  transition:
    opacity 0.42s cubic-bezier(0.16, 1, 0.3, 1),
    transform 0.42s cubic-bezier(0.16, 1, 0.3, 1);
  transition-delay: calc(20ms + var(--reveal-order, 0) * 55ms);
  transform: translateY(16px);
}

.data-reveal-order3 {
  --reveal-order: 3;
}
.data-reveal-order5,
:deep(.data-reveal-order5) {
  --reveal-order: 5;
}
.data-reveal-order7,
:deep(.data-reveal-order7) {
  --reveal-order: 7;
}

.auth-page-ready .auth-reveal,
.auth-page-ready :deep(.auth-reveal) {
  opacity: 1;
  transform: translateY(0);
}
</style>
