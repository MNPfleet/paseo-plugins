// Shared visual language for the TaskWarrior dashboard and the Inbox tab.
// Sayr-clean palette — light, warm paper; theme.colors take precedence when present.
export const SAYR = {
  bg: "#F7F6F2",
  surface: "#FFFFFF",
  surface2: "#F1EFEA",
  border: "#E8E5DF",
  text: "#1C1B1A",
  muted: "#75706A",
  faint: "#A8A29A",
  accent: "#2F6F5E",
  // Priority dots: H red, M amber, L blue, none gray
  priH: "#E5484D",
  priM: "#E8A00C",
  priL: "#2F7ED6",
  priNone: "#CFCCC6",
};

export interface AppPalette {
  bg: string;
  surface: string;
  surface2: string;
  text: string;
  muted: string;
  border: string;
  success: string;
  warn: string;
  error: string;
  accent: string;
}

/** Dashboard palette: host theme first, Sayr fallbacks second. */
export function appTheme(theme: any): AppPalette {
  const c: any = (theme as any)?.colors || {};
  return {
    bg: c.background ?? c.surface0 ?? SAYR.bg,
    surface: c.surface ?? c.surface1 ?? SAYR.surface,
    surface2: c.surface2 ?? SAYR.surface2,
    text: c.foreground ?? SAYR.text,
    muted: c.foregroundMuted ?? SAYR.muted,
    border: c.border ?? SAYR.border,
    success: c.statusSuccess ?? "#3E9B6A",
    warn: c.statusWarning ?? SAYR.priM,
    error: c.statusDanger ?? SAYR.priH,
    accent: c.accent ?? SAYR.accent,
  };
}
