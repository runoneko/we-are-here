import { useSyncExternalStore } from 'react';
import { DEFAULT_THEME, STORAGE_KEY, THEMES, themeById, type Theme } from './registry';

/** The saved choice is only a preference: a missing, blocked or tampered value falls back to the default theme. */
export function savedThemeId(): string {
  try { const v = localStorage.getItem(STORAGE_KEY); if (v && THEMES.some((t) => t.id === v)) return v; } catch { /* storage blocked */ }
  return DEFAULT_THEME;
}
let current = typeof document !== 'undefined' ? savedThemeId() : DEFAULT_THEME;
const listeners = new Set<() => void>();
const reduced = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function applyTheme(id: string, animate = false) {
  const t = themeById(id); current = t.id;
  const root = document.documentElement;
  if (animate && !reduced()) { document.body.classList.add('theme-fade'); setTimeout(() => document.body.classList.remove('theme-fade'), 260); }
  root.dataset.theme = t.id;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t.tokens.bg);
  listeners.forEach((f) => f());
}
export function setTheme(id: string) {
  applyTheme(id, true);
  try { if (current === DEFAULT_THEME) localStorage.removeItem(STORAGE_KEY); else localStorage.setItem(STORAGE_KEY, current); } catch { /* the choice just will not persist */ }
}
export const useTheme = (): Theme => themeById(useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f); }, () => current));
/** Reads the active theme's colour from CSS (single source of truth, also for the WebGL globe). */
export const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue('--' + name).trim();
if (typeof window !== 'undefined') addEventListener('storage', (e) => { if (e.key === STORAGE_KEY) applyTheme(savedThemeId()); });   // another tab changed it
