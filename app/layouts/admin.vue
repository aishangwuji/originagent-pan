<template>
  <div class="admin-shell">
    <NauticalBackdrop />
    <AdminHeader />
    <AdminNav />
    <main
      class="nautical-content w-full max-w-7xl mx-auto px-2 py-6 sm:px-6 flex-1"
    >
      <slot />
    </main>
    <UFooter
      class="nautical-content w-full"
      :ui="{
        container:
          'max-w-7xl px-2 sm:px-6 py-5 lg:flex-col lg:items-center lg:justify-center lg:gap-y-2',
        center: 'flex-col gap-2 w-full',
      }"
    >
      <div class="ornament-rule w-full" aria-hidden="true">
        <span class="ornament-star">✦</span>
      </div>
      <p class="footer-motto">CAPTAIN'S ROOM · 管理后台</p>
      <ULink
        to="https://github.com/aishangwuji/polaris-search"
        target="_blank"
        no-rel
        class="text-xs"
      >
        GitHub
      </ULink>
    </UFooter>
  </div>
</template>
