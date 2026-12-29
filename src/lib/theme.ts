import { useEffect, useState } from "react";

export type ThemeMode = "dark" | "light";
export type ThemeAccent = "emerald" | "cobalt";

export interface SavdoProThemeConfig {
  mode: ThemeMode;
  accent: ThemeAccent;
}

const THEME_STORAGE_KEY = "savdopro_theme_v1";
const THEME_EVENT = "savdopro:theme-changed";

const DEFAULT_THEME: SavdoProThemeConfig = {
  mode: "dark",
  accent: "emerald",
};

export function loadThemeConfig(): SavdoProThemeConfig {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_THEME };
    const parsed = JSON.parse(raw) as Partial<SavdoProThemeConfig>;
    return {
      mode: parsed.mode === "light" ? "light" : "dark",
      accent: parsed.accent === "cobalt" ? "cobalt" : "emerald",
    };
  } catch {
    return { ...DEFAULT_THEME };
  }
}

export function applyThemeToDom(cfg: SavdoProThemeConfig): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (cfg.mode === "light") {
    root.classList.remove("dark");
    root.classList.add("light");
  } else {
    root.classList.remove("light");
    root.classList.add("dark");
  }
  root.setAttribute("data-accent", cfg.accent);
  root.style.colorScheme = cfg.mode;

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute("content", cfg.mode === "light" ? "#F4F6F8" : "#10131A");
  }
}

export function saveThemeConfig(patch: Partial<SavdoProThemeConfig>): SavdoProThemeConfig {
  const next: SavdoProThemeConfig = { ...loadThemeConfig(), ...patch };
  try {
    localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(next));
  } catch {}
  applyThemeToDom(next);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: next }));
  }
  return next;
}

export function toggleThemeMode(): SavdoProThemeConfig {
  const cur = loadThemeConfig();
  return saveThemeConfig({ mode: cur.mode === "dark" ? "light" : "dark" });
}

export function useThemeConfig(): SavdoProThemeConfig {
  const [cfg, setCfg] = useState<SavdoProThemeConfig>(() => loadThemeConfig());

  useEffect(() => {
    const cur = loadThemeConfig();
    applyThemeToDom(cur);
    setCfg(cur);

    const onChanged = () => {
      const next = loadThemeConfig();
      applyThemeToDom(next);
      setCfg(next);
    };
    window.addEventListener(THEME_EVENT, onChanged);
    window.addEventListener("storage", onChanged);
    return () => {
      window.removeEventListener(THEME_EVENT, onChanged);
      window.removeEventListener("storage", onChanged);
    };
  }, []);

  return cfg;
}
