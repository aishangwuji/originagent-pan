import { reactive, watch, computed, readonly, ref, type Ref } from "vue";
import { useStorage } from "@vueuse/core";

/**
 * 「航海图志」主题预设
 *
 * 与北向行者保持一致：主题是固定的设计套件，不再暴露主色 / 中性色 / 圆角
 * 的自由组合，避免用户把品牌色改乱。当前只提供一套预设，后续要扩展时
 * 在 themePresets 里追加，并在 theme-nautical.css 里补 [data-theme] 令牌。
 */
export interface ThemePreset {
  id: "navigation";
  name: string;
  latin: string;
  description: string;
  previewColors: string[];
}

export const themePresets: ThemePreset[] = [
  {
    id: "navigation",
    name: "航海图志",
    latin: "NAVIGATION",
    description: "羊皮纸底、朱砂红点缀、经纬线网格 —— 复古探险风",
    previewColors: ["#f1e6cb", "#b8412c", "#b8860b", "#2c5f7c", "#2a1d10"],
  },
];

export const fontSizes = [15, 16, 17, 18, 20];

export type ThemePresetId = (typeof themePresets)[number]["id"];
export type FontSizeValue = (typeof fontSizes)[number];

export interface ThemeSettings {
  preset: ThemePresetId;
  fontSize: FontSizeValue;
}

const defaults: ThemeSettings = {
  preset: "navigation",
  fontSize: 16,
};

const STORAGE_KEY = "xiageba-nautical-theme";

const settings = reactive<ThemeSettings>({ ...defaults });

type StoredTheme = Partial<ThemeSettings> | null;
let storedThemeRef: Ref<StoredTheme> | null = null;
let isColorModeWatched = false;

const jsonStorageSerializer = {
  read: (value: string): StoredTheme => {
    try {
      return value ? (JSON.parse(value) as StoredTheme) : null;
    } catch {
      return null;
    }
  },
  write: (value: StoredTheme): string => JSON.stringify(value),
};

function getStoredTheme() {
  if (!storedThemeRef && import.meta.client) {
    storedThemeRef = useStorage<StoredTheme>(
      STORAGE_KEY,
      null,
      undefined,
      {
        serializer: jsonStorageSerializer,
        onError: () => {},
      },
    );

    watch(storedThemeRef, (stored) => {
      if (!stored || typeof stored !== "object") return;
      const changed = (Object.keys(stored) as (keyof ThemeSettings)[]).some(
        (key) => stored[key] !== settings[key],
      );
      if (changed) applyThemeSettings(stored, false);
    });
  }
  return storedThemeRef || ref(null);
}

function isThemePresetId(v: string): v is ThemePresetId {
  return themePresets.some((preset) => preset.id === v);
}

function isFontSizeValue(v: number): v is FontSizeValue {
  return (fontSizes as readonly number[]).includes(v);
}

/** 把主题落到 <html>：data-theme 选择令牌，light 类锁定浅色 */
function applyThemeToDocument() {
  if (!import.meta.client) return;
  const root = document.documentElement;
  root.setAttribute("data-theme", settings.preset);
  root.setAttribute("data-mode", "light");
  root.classList.add("light");
  root.classList.remove("dark");
  root.style.fontSize = `${settings.fontSize}px`;
}

export function applyThemeSettings(
  patch: Partial<ThemeSettings>,
  persist = true,
) {
  if (patch.preset && isThemePresetId(patch.preset)) {
    settings.preset = patch.preset;
  }
  if (typeof patch.fontSize === "number" && isFontSizeValue(patch.fontSize)) {
    settings.fontSize = patch.fontSize;
  }

  applyThemeToDocument();

  if (persist && import.meta.client) {
    getStoredTheme().value = { ...settings };
  }
}

export function loadThemeSettings() {
  if (!import.meta.client) return;
  applyThemeToDocument();
  const stored = getStoredTheme().value;
  if (!stored || typeof stored !== "object") return;
  applyThemeSettings(stored, false);
}

export function resetThemeSettings() {
  applyThemeSettings(
    {
      preset: defaults.preset,
      fontSize: defaults.fontSize,
    },
    true,
  );
}

export function useThemeConfig() {
  const colorMode = useColorMode();

  // 主题固定浅色：无论系统偏好或旧缓存是什么，都纠正回 light
  if (import.meta.client) {
    if (colorMode.preference !== "light") {
      colorMode.preference = "light";
    }
    if (colorMode.value !== "light") {
      colorMode.value = "light";
    }

    if (!isColorModeWatched) {
      isColorModeWatched = true;
      watch(
        () => colorMode.value,
        (value) => {
          if (value !== "light") {
            colorMode.preference = "light";
          }
        },
      );
    }
  }

  return {
    settings: readonly(settings),
    themePresets,
    fontSizes,
    apply: applyThemeSettings,
    load: loadThemeSettings,
    reset: resetThemeSettings,
    isDefaultTheme: computed(
      () =>
        settings.preset === defaults.preset &&
        settings.fontSize === defaults.fontSize,
    ),
  };
}
