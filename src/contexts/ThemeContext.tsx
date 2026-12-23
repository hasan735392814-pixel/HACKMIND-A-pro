import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

import {
  THEME_STORAGE_KEY,
  applyThemeToDocument,
  persistTheme,
  readStoredTheme,
  type Theme
} from '../utils/theme';

export type { Theme };
export { THEME_STORAGE_KEY };

interface ThemeContextValue {
  theme: Theme;
  toggleTheme: () => void;
  setTheme: (theme: Theme) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(() => readStoredTheme());

  useEffect(() => {
    applyThemeToDocument(theme);
    persistTheme(theme);
  }, [theme]);

  const setTheme = useCallback((next: Theme) => {
    const safeTheme: Theme = next === 'dark' ? 'dark' : 'light';
    setThemeState(safeTheme);
    applyThemeToDocument(safeTheme);
    persistTheme(safeTheme);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => {
      const next: Theme = prev === 'dark' ? 'light' : 'dark';
      applyThemeToDocument(next);
      persistTheme(next);
      return next;
    });
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}
