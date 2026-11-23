<script setup lang="ts">
import { Check, Palette, RotateCcw, X } from "@lucide/vue";
import {
  type FontSizeValue,
  type ThemePresetId,
} from "~/composables/useThemeConfig";

const {
  settings,
  themePresets,
  fontSizes,
  apply,
  reset,
  isDefaultTheme,
} = useThemeConfig();

const fontSizeLabels: Record<FontSizeValue, string> = {
  15: "小",
  16: "默认",
  17: "中",
  18: "大",
  20: "特大",
};

function selectPreset(preset: ThemePresetId) {
  apply({ preset });
}

function selectFontSize(fontSize: FontSizeValue) {
  apply({ fontSize });
}
</script>

<template>
  <UPopover
    modal
    :content="{
      side: 'bottom',
      sideOffset: 8,
      collisionPadding: 8,
    }"
    :ui="{ content: 'p-0 max-h-[70vh] overflow-y-auto w-full' }"
  >
    <UTooltip ignoreNonKeyboardFocus text="主题设置">
      <UButton color="neutral" variant="ghost" square aria-label="主题设置">
        <Palette class="size-5" />
      </UButton>
    </UTooltip>

    <template #content="{ close }">
      <div class="theme-panel">
        <div class="theme-panel-head">
          <div>
            <p class="theme-panel-eyebrow">CHART OF SOUND</p>
            <h3 class="theme-panel-title">主题设置</h3>
          </div>
          <div class="theme-panel-actions">
            <UButton
              v-if="!isDefaultTheme"
              color="neutral"
              variant="ghost"
              square
              icon="i-lucide-rotate-ccw"
              aria-label="恢复默认"
              title="恢复默认"
              @click="reset"
            >
              <RotateCcw class="size-4" />
            </UButton>
            <UButton
              color="neutral"
              variant="ghost"
              square
              aria-label="关闭"
              title="关闭"
              @click="close"
            >
              <X class="size-4" />
            </UButton>
          </div>
        </div>

        <section>
          <p class="theme-section-label">主题预设</p>
          <div class="preset-list">
            <button
              v-for="preset in themePresets"
              :key="preset.id"
              type="button"
              class="preset-card"
              :class="{ active: settings.preset === preset.id }"
              :aria-pressed="settings.preset === preset.id"
              @click="selectPreset(preset.id)"
            >
              <span class="preset-swatches" aria-hidden="true">
                <span
                  v-for="color in preset.previewColors"
                  :key="color"
                  class="preset-swatch"
                  :style="{ background: color }"
                />
              </span>
              <span class="preset-meta">
                <span class="preset-name">
                  {{ preset.name }}
                  <span class="preset-latin">{{ preset.latin }}</span>
                </span>
                <span class="preset-desc">{{ preset.description }}</span>
              </span>
              <Check v-if="settings.preset === preset.id" class="preset-check" />
            </button>
          </div>
        </section>

        <section>
          <p class="theme-section-label">文字大小</p>
          <div class="font-grid">
            <button
              v-for="value in fontSizes"
              :key="value"
              type="button"
              class="font-chip"
              :class="{ active: settings.fontSize === value }"
              :aria-pressed="settings.fontSize === value"
              @click="selectFontSize(value)"
            >
              {{ fontSizeLabels[value] }}
            </button>
          </div>
        </section>

        <p class="theme-note">
          羊皮纸浅色已锁定 · 朱砂 / 古金 / 海图蓝
        </p>
      </div>
    </template>
  </UPopover>
</template>

<style scoped>
.theme-panel {
  width: 20rem;
  padding: 1rem 1.1rem 1.1rem;
  background: var(--parchment-light);
  color: var(--ink);
}

.theme-panel-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
  padding-bottom: 0.7rem;
  margin-bottom: 0.9rem;
  border-bottom: 1px solid var(--ink-light);
}

.theme-panel-eyebrow {
  margin: 0 0 0.15rem;
  font-family: var(--font-title);
  font-size: 8px;
  font-weight: 600;
  letter-spacing: 0.28em;
  color: var(--vermilion);
}

.theme-panel-title {
  margin: 0;
  font-family: var(--font-title);
  font-size: 1rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: var(--ink);
}

.theme-panel-actions {
  display: flex;
  align-items: center;
  gap: 0.15rem;
}

.theme-section-label {
  margin: 0 0 0.5rem;
  font-family: var(--font-title);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.18em;
  color: var(--ink-faded);
  text-transform: uppercase;
}

section + section {
  margin-top: 1rem;
}

.preset-list {
  display: grid;
  gap: 0.45rem;
}

.preset-card {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 0.65rem;
  width: 100%;
  padding: 0.65rem 0.7rem;
  border: 1px solid var(--ink-light);
  border-radius: 2px;
  background: var(--parchment);
  text-align: left;
  cursor: pointer;
  transition:
    border-color 0.2s ease,
    background 0.2s ease;
}

.preset-card:hover {
  border-color: var(--ink-faded);
  background: var(--parchment-dark);
}

.preset-card.active {
  border-color: var(--vermilion);
  background: var(--parchment-light);
  box-shadow: 0 0 0 3px rgba(184, 65, 44, 0.1);
}

.preset-swatches {
  display: flex;
  flex-shrink: 0;
  border: 1px solid var(--ink-light);
  border-radius: 2px;
  overflow: hidden;
}

.preset-swatch {
  width: 11px;
  height: 34px;
}

.preset-meta {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}

.preset-name {
  font-family: var(--font-title);
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: var(--ink);
}

.preset-latin {
  margin-left: 0.35rem;
  font-size: 8px;
  font-weight: 500;
  letter-spacing: 0.14em;
  color: var(--ink-faded);
}

.preset-desc {
  font-size: 11px;
  line-height: 1.45;
  color: var(--ink-faded);
}

.preset-check {
  position: absolute;
  top: 0.55rem;
  right: 0.55rem;
  width: 14px;
  height: 14px;
  color: var(--vermilion);
}

.font-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 0.3rem;
}

.font-chip {
  padding: 0.35rem 0.2rem;
  border: 1px solid var(--ink-light);
  border-radius: 2px;
  background: var(--parchment);
  color: var(--ink-soft);
  font-family: var(--font-title);
  font-size: 11px;
  letter-spacing: 0.04em;
  cursor: pointer;
  transition:
    color 0.2s ease,
    border-color 0.2s ease,
    background 0.2s ease;
}

.font-chip:hover {
  border-color: var(--ink-faded);
  color: var(--ink);
}

.font-chip.active {
  border-color: var(--vermilion);
  background: var(--vermilion);
  color: var(--parchment-light);
}

.theme-note {
  margin: 1rem 0 0;
  padding-top: 0.7rem;
  border-top: 1px solid var(--ink-light);
  font-family: var(--font-title);
  font-size: 9px;
  font-style: italic;
  letter-spacing: 0.08em;
  color: var(--ink-faded);
  text-align: center;
}
</style>
