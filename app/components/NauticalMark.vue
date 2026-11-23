<template>
  <svg
    viewBox="0 0 64 64"
    fill="none"
    aria-hidden="true"
    focusable="false"
    class="nautical-mark"
  >
    <circle
      cx="32"
      cy="32"
      r="29"
      stroke="currentColor"
      stroke-width="1.4"
    />
    <circle
      cx="32"
      cy="32"
      r="23"
      stroke="currentColor"
      stroke-width="0.7"
      stroke-dasharray="2 3"
      opacity="0.7"
    />
    <circle cx="32" cy="32" r="16" stroke="currentColor" stroke-width="0.9" />
    <path
      d="M32 6 35.4 28.6 58 32 35.4 35.4 32 58 28.6 35.4 6 32 28.6 28.6Z"
      fill="currentColor"
      opacity="0.92"
    />
    <path
      d="M32 6 35.4 28.6 58 32 32 30.2Z"
      fill="var(--parchment-light, #f7eed8)"
      opacity="0.85"
    />
    <circle
      cx="32"
      cy="32"
      r="3.2"
      fill="var(--parchment-light, #f7eed8)"
      stroke="currentColor"
      stroke-width="0.9"
    />
    <g
      stroke="currentColor"
      stroke-width="0.7"
      opacity="0.7"
      stroke-linecap="round"
    >
      <path d="M32 1.5v3.5" />
      <path d="M32 59v3.5" />
      <path d="M1.5 32h3.5" />
      <path d="M59 32h3.5" />
    </g>
  </svg>
</template>

<style scoped>
.nautical-mark {
  display: block;
  width: 100%;
  height: 100%;
}
</style>
