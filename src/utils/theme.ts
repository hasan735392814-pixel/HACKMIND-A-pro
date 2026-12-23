export type Theme = 'dark' | 'light';

export const THEME_STORAGE_KEY = 'hackmind_theme';
const LIGHT_THEME_COLOR = '#EFF6FF';
const DARK_THEME_COLOR = '#070D1F';

export function readStoredTheme(): Theme {
  try {
    if (typeof localStorage === 'undefined') return 'light';
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    return raw === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function applyThemeToDocument(theme: Theme): void {
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'dark' ? DARK_THEME_COLOR : LIGHT_THEME_COLOR);
    }
  }
}

export function persistTheme(theme: Theme): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    }
  } catch {
    // Ignore storage access errors in restricted WebViews or private mode
  }
}
