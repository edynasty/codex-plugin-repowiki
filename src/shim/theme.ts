export interface PluginThemeColors {
  surface0: string;
  surface1: string;
  surface2: string;
  border: string;
  foreground: string;
  foregroundMuted: string;
  accent: string;
  accentForeground: string;
  statusSuccess: string;
  statusWarning: string;
  statusDanger: string;
}

export interface PluginTheme {
  mode: "light" | "dark";
  colors: PluginThemeColors;
}

const DARK_DEFAULTS: PluginThemeColors = {
  surface0: "#16171a",
  surface1: "#1e2025",
  surface2: "#262930",
  border: "#2f333d",
  foreground: "#f2f4f8",
  foregroundMuted: "#9aa2b1",
  accent: "#3b82f6",
  accentForeground: "#ffffff",
  statusSuccess: "#22c55e",
  statusWarning: "#f59e0b",
  statusDanger: "#ef4444",
};

const LIGHT_DEFAULTS: PluginThemeColors = {
  surface0: "#ffffff",
  surface1: "#f7f8fa",
  surface2: "#eef0f4",
  border: "#e2e6ee",
  foreground: "#111827",
  foregroundMuted: "#6b7280",
  accent: "#2563eb",
  accentForeground: "#ffffff",
  statusSuccess: "#16a34a",
  statusWarning: "#d97706",
  statusDanger: "#dc2626",
};

export function buildTheme(
  mode: "light" | "dark",
  cssVars: Record<string, string> = {},
): PluginTheme {
  const base = mode === "dark" ? DARK_DEFAULTS : LIGHT_DEFAULTS;
  const pick = (keys: string[], fallback: string) => {
    for (const key of keys) {
      const val = cssVars[key]?.trim();
      if (val) return val;
    }
    return fallback;
  };

  return {
    mode,
    colors: {
      surface0: pick(
        ["--codex-bg", "--color-background-primary", "--bg-primary"],
        base.surface0,
      ),
      surface1: pick(
        ["--codex-surface1", "--color-background-secondary", "--surface-primary", "--bg-secondary"],
        base.surface1,
      ),
      surface2: pick(
        ["--codex-surface2", "--color-background-tertiary", "--surface-secondary"],
        base.surface2,
      ),
      border: pick(
        ["--codex-border", "--color-border-secondary", "--color-border-primary", "--border-light", "--border-medium"],
        base.border,
      ),
      foreground: pick(
        ["--codex-fg", "--color-text-primary", "--text-primary"],
        base.foreground,
      ),
      foregroundMuted: pick(
        ["--codex-fg-muted", "--color-text-secondary", "--text-secondary"],
        base.foregroundMuted,
      ),
      accent: pick(
        ["--codex-accent", "--color-text-info", "--accent-primary"],
        base.accent,
      ),
      accentForeground: pick(
        ["--codex-accent-fg", "--color-text-inverse"],
        base.accentForeground,
      ),
      statusSuccess: base.statusSuccess,
      statusWarning: base.statusWarning,
      statusDanger: base.statusDanger,
    },
  };
}
