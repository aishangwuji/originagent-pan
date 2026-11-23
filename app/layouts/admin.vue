<template>
  <div class="admin-shell">
    <NauticalBackdrop />
    <AdminHeader />
    <AdminNav />
    <main class="nautical-content max-w-7xl mx-auto px-2 py-6 sm:px-6">
      <slot />
    </main>
    <UFooter class="nautical-content">
      <div class="ornament-rule w-full mb-2" aria-hidden="true">
        <span class="ornament-star">✦</span>
      </div>
      <ULink to="https://github.com/liumingye/xiageba2" target="_blank" no-rel>
        GitHub
      </ULink>
    </UFooter>
  </div>
</template>
