<script setup lang="ts">
import { useAuth } from "~/composables/useAuth";
import { useRouter } from "vue-router";

const { username, logout } = useAuth();
const router = useRouter();
const { siteShortTitle } = await useSiteSeo();
const siteName = computed(() => siteShortTitle || "下歌吧");

const handleLogout = () => {
  logout();
  router.push("/admin/login");
};
</script>

<template>
  <header class="nautical-admin-header p-3 sm:p-4">
    <div class="flex items-center justify-between max-w-7xl mx-auto gap-3">
      <NuxtLink to="/admin" class="brand-lockup" aria-label="管理后台首页">
        <NauticalMark class="brand-mark" />
        <span class="brand-words">
          <span class="brand-name">
            {{ siteName }}<span class="brand-star">✦</span>
          </span>
          <span class="brand-latin">CAPTAIN'S ROOM · 管理后台</span>
        </span>
      </NuxtLink>

      <div class="flex items-center gap-3">
        <span
          class="hidden sm:inline font-title text-xs tracking-[0.14em] text-muted"
        >
          {{ username }}
        </span>
        <UButton
          color="neutral"
          variant="outline"
          icon="i-lucide-log-out"
          @click="handleLogout"
        >
          退出
        </UButton>
      </div>
    </div>
  </header>
</template>
