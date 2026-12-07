import React, { useEffect, useMemo, useRef, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Pressable, Text, View } from "react-native";
import type { HostTransport } from "../shared/protocol";
import { PluginHostProvider, usePluginHost } from "../shim/plugin-client";
import { Icon, ToastProvider } from "../shim/plugin-client-ui";
import { buildTheme, type PluginTheme } from "../shim/theme";
import { resolveActiveProjectHint } from "../shim/transport";
import { WikiView } from "../client/WikiView";
import { RepoWikiSettingsScreen } from "../client/SettingsScreen";

export interface RepoWikiAppProps {
  transport: HostTransport;
  initialTheme?: PluginTheme;
  embedded?: boolean;
  portalContainer?: HTMLElement | ShadowRoot | null;
  onRequestClose?: () => void;
  onHeartbeat?: () => void;
}

function RepoWikiShell({
  embedded,
  onRequestClose,
}: {
  embedded: boolean;
  onRequestClose?: () => void;
}) {
  const { theme, transport, projects } = usePluginHost();
  const [view, setView] = useState<"wiki" | "settings">("wiki");
  const [activeRoot, setActiveRoot] = useState<string | undefined>(undefined);
  const [pendingHint, setPendingHint] = useState<string | null>(
    () => transport.getActiveProjectPath(),
  );
  const userNavigatedRef = useRef(false);
  const [compact, setCompact] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth < 780 : false,
  );

  useEffect(() => {
    const unsub = transport.onActiveProjectChange((hint) => {
      if (hint && !userNavigatedRef.current) {
        setPendingHint(hint);
      }
    });
    const onResize = () => setCompact(window.innerWidth < 780);
    window.addEventListener("resize", onResize);
    return () => {
      unsub();
      window.removeEventListener("resize", onResize);
    };
  }, [transport]);

  useEffect(() => {
    if (!pendingHint || projects.length === 0 || userNavigatedRef.current) return;
    const resolved = resolveActiveProjectHint(pendingHint, projects);
    if (resolved) {
      setActiveRoot(resolved);
      setView("wiki");
    }
    setPendingHint(null);
  }, [pendingHint, projects]);

  const activeProjectName = useMemo(() => {
    if (!activeRoot) return undefined;
    return projects.find((p) => p.rootPath === activeRoot)?.displayName;
  }, [projects, activeRoot]);

  return (
    <View
      style={{
        flex: 1,
        width: "100%",
        height: "100%",
        backgroundColor: theme.colors.surface0,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 14,
          paddingVertical: 8,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
          backgroundColor: theme.colors.surface1,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Pressable
            onPress={() => {
              userNavigatedRef.current = true;
              setActiveRoot(undefined);
              setView("wiki");
            }}
            style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
          >
            <Icon name="BookOpen" size={16} color={theme.colors.accent} />
            <Text style={{ fontSize: 13.5, fontWeight: "600", color: theme.colors.foreground }}>
              RepoWiki
            </Text>
          </Pressable>
          {activeRoot && view === "wiki" ? (
            <Pressable
              onPress={() => {
                userNavigatedRef.current = true;
                setActiveRoot(undefined);
              }}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 6,
                backgroundColor: theme.colors.surface2,
              }}
            >
              <Text style={{ fontSize: 11.5, color: theme.colors.foregroundMuted }}>
                All Projects
              </Text>
            </Pressable>
          ) : null}
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Pressable
            onPress={() => {
              userNavigatedRef.current = true;
              setView((v) => (v === "settings" ? "wiki" : "settings"));
            }}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 5,
              paddingHorizontal: 8,
              paddingVertical: 4,
              borderRadius: 6,
              backgroundColor:
                view === "settings" ? theme.colors.surface2 : "transparent",
            }}
          >
            <Icon name="Settings" size={14} color={theme.colors.foregroundMuted} />
            <Text style={{ fontSize: 12, color: theme.colors.foregroundMuted }}>
              {view === "settings" ? "Back" : "Settings"}
            </Text>
          </Pressable>

          {embedded && onRequestClose ? (
            <Pressable
              onPress={onRequestClose}
              style={{
                padding: 4,
                borderRadius: 6,
                backgroundColor: theme.colors.surface2,
              }}
            >
              <Icon name="X" size={14} color={theme.colors.foregroundMuted} />
            </Pressable>
          ) : null}
        </View>
      </View>

      <View style={{ flex: 1, minHeight: 0 }}>
        {view === "settings" ? (
          <View style={{ flex: 1, padding: 16, overflowY: "auto" as never }}>
            <RepoWikiSettingsScreen
              theme={theme}
              layout={{ compact }}
              host={{ id: "codex-local" }}
            />
          </View>
        ) : (
          <WikiView
            key={activeRoot ?? "__lobby__"}
            theme={theme}
            compact={compact}
            hostId="codex-local"
            initialRootPath={activeRoot}
            initialProjectName={activeProjectName}
            onOpenSettings={() => setView("settings")}
          />
        )}
      </View>
    </View>
  );
}

export function RepoWikiApp({
  transport,
  initialTheme,
  embedded = false,
  portalContainer = null,
  onRequestClose,
  onHeartbeat,
}: RepoWikiAppProps) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: 1,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  useEffect(() => {
    if (!onHeartbeat) return;
    onHeartbeat();
    const timer = setInterval(onHeartbeat, 10_000);
    return () => clearInterval(timer);
  }, [onHeartbeat]);

  const resolvedTheme = useMemo(() => {
    if (initialTheme) return initialTheme;
    const isDark =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-color-scheme: dark)").matches;
    return buildTheme(isDark ? "dark" : "light");
  }, [initialTheme]);

  return (
    <QueryClientProvider client={queryClient}>
      <PluginHostProvider
        transport={transport}
        initialTheme={resolvedTheme}
        portalContainer={portalContainer}
      >
        <ToastProvider>
          <RepoWikiShell embedded={embedded} onRequestClose={onRequestClose} />
        </ToastProvider>
      </PluginHostProvider>
    </QueryClientProvider>
  );
}
