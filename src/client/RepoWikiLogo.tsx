import React from "react";
import type { PluginTheme } from "@getpaseo/plugin";

export interface RepoWikiLogoProps {
  theme: PluginTheme;
  size?: number;
  monochrome?: boolean;
}

/**
 * Theme-adaptive RepoWiki brand mark: open codex + git branch nodes + structured doc lines.
 * Automatically tracks Codex's active light/dark theme tokens.
 */
export function RepoWikiLogo({
  theme,
  size = 18,
  monochrome = false,
}: RepoWikiLogoProps) {
  const isDark = theme.mode === "dark";
  const ink = theme.colors.foreground;
  const accent = monochrome
    ? ink
    : isDark
      ? "#34D399"
      : "#059669";
  const muted = monochrome
    ? ink
    : theme.colors.foregroundMuted;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      style={{ display: "block", flexShrink: 0 }}
    >
      {!monochrome ? (
        <path
          d="M2.5 5C2.5 4.45 2.95 4 3.5 4H9.2C10.75 4 12 5.25 12 6.8V19.9C11.4 18.95 10.35 18.4 9.1 18.4H3.5C2.95 18.4 2.5 17.95 2.5 17.4V5Z"
          fill={accent}
          fillOpacity={isDark ? 0.16 : 0.12}
        />
      ) : null}
      <path
        d="M12 6.8C12 5.25 10.75 4 9.2 4H3.5C2.95 4 2.5 4.45 2.5 5V17.4C2.5 17.95 2.95 18.4 3.5 18.4H9.1C10.35 18.4 11.4 18.95 12 19.9C12.6 18.95 13.65 18.4 14.9 18.4H20.5C21.05 18.4 21.5 17.95 21.5 17.4V5C21.5 4.45 21.05 4 20.5 4H14.8C13.25 4 12 5.25 12 6.8Z"
        stroke={ink}
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M12 6.8V19.9"
        stroke={ink}
        strokeWidth={1.65}
        strokeLinecap="round"
      />
      <path
        d="M6.4 8.7V14.2"
        stroke={accent}
        strokeWidth={1.5}
        strokeLinecap="round"
      />
      <path
        d="M6.4 12.1C6.4 10.95 7.2 10.6 8.6 10.6"
        stroke={accent}
        strokeWidth={1.5}
        strokeLinecap="round"
      />
      <circle cx={6.4} cy={8.2} r={1.2} fill={accent} />
      <circle cx={6.4} cy={14.5} r={1.2} fill={accent} />
      <circle cx={8.9} cy={10.6} r={1.2} fill={accent} />
      <path
        d="M14.8 9.2H18.4"
        stroke={accent}
        strokeWidth={1.6}
        strokeLinecap="round"
      />
      <path
        d="M14.8 12.5H18.4"
        stroke={muted}
        strokeWidth={1.45}
        strokeLinecap="round"
      />
      <path
        d="M14.8 15.4H17.2"
        stroke={muted}
        strokeWidth={1.45}
        strokeLinecap="round"
      />
    </svg>
  );
}
