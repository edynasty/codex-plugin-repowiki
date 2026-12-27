import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Pressable, Text, View } from "react-native";
import type { HostTransport } from "../shared/protocol";
import { wikiInstallRwikiRpc, wikiRwikiStatusRpc } from "../shared/rpc";
import { PluginHostProvider, usePluginHost, useRpc } from "../shim/plugin-client";
import { Icon, ToastProvider, useToast } from "../shim/plugin-client-ui";
import { buildTheme, type PluginTheme } from "../shim/theme";
import { resolveActiveProjectHint } from "../shim/transport";
import { InstallRwikiConfirmModal } from "../client/InstallRwikiConfirmModal";
import { useUiLocale } from "../client/i18n";
import { RepoWikiLogo } from "../client/RepoWikiLogo";
import { WikiView } from "../client/WikiView";
import { RepoWikiSettingsScreen } from "../client/SettingsScreen";

export interface HostChromeInsets {
  topRightClearance: number;
  bottomClearance: number;
}

export interface RepoWikiAppProps {
  transport: HostTransport;
  initialTheme?: PluginTheme;
  embedded?: boolean;
  initialView?: "wiki" | "settings";
  initialHostInsets?: HostChromeInsets;
  subscribeHostInsets?: (cb: (insets: HostChromeInsets) => void) => () => void;
  portalContainer?: HTMLElement | ShadowRoot | null;
  onRequestClose?: () => void;
  onHeartbeat?: () => void;
}

function RepoWikiShell({
  embedded,
  initialView = "wiki",
  initialHostInsets,
  subscribeHostInsets,
  onRequestClose,
}: {
  embedded: boolean;
  initialView?: "wiki" | "settings";
  initialHostInsets?: HostChromeInsets;
  subscribeHostInsets?: (cb: (insets: HostChromeInsets) => void) => () => void;
  onRequestClose?: () => void;
}) {
  const { theme, transport, projects } = usePluginHost();
  const { tr } = useUiLocale();
  const toast = useToast();
  const queryClient = useQueryClient();
  const fetchRwikiStatus = useRpc(wikiRwikiStatusRpc);
  const installRwiki = useRpc(wikiInstallRwikiRpc);

  const [view, setView] = useState<"wiki" | "settings">(initialView);
  const [activeRoot, setActiveRoot] = useState<string | undefined>(undefined);
  const [installModalOpen, setInstallModalOpen] = useState(false);
  const [hostInsets, setHostInsets] = useState<HostChromeInsets>(
    () => initialHostInsets ?? { topRightClearance: 0, bottomClearance: 0 },
  );
  const [pendingHint, setPendingHint] = useState<string | null>(
    () => transport.getActiveProjectPath(),
  );
  const userNavigatedRef = useRef(initialView === "settings");
  const [compact, setCompact] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth < 780 : false,
  );

  useEffect(() => {
    if (!subscribeHostInsets) return;
    return subscribeHostInsets((next) => setHostInsets(next));
  }, [subscribeHostInsets]);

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

  const rwikiStatusQuery = useQuery({
    queryKey: ["repowiki", "rwiki-status"],
    queryFn: () => fetchRwikiStatus({}),
    staleTime: 60_000,
  });

  const installMutation = useMutation({
    mutationFn: () => installRwiki({ method: "release" }),
    onSuccess: async (res) => {
      if (res.ok) {
        toast.show(res.message, { variant: "success" });
        await queryClient.invalidateQueries({ queryKey: ["repowiki"] });
        await rwikiStatusQuery.refetch();
      } else {
        toast.error(res.message);
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : String(err));
    },
  });

  const activeProjectName = useMemo(() => {
    if (!activeRoot) return undefined;
    return projects.find((p) => p.rootPath === activeRoot)?.displayName;
  }, [projects, activeRoot]);

  const rwikiStatus = rwikiStatusQuery.data;
  const rwikiVersionShort = useMemo(() => {
    const raw = (rwikiStatus?.version ?? "").trim();
    if (!raw) return "";
    const match = raw.match(/v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/);
    return match ? (match[0].startsWith("v") ? match[0] : `v${match[0]}`) : raw;
  }, [rwikiStatus?.version]);

  const headerPaddingRight = Math.max(14, hostInsets.topRightClearance);

  return (
    <View
      style={{
        flex: 1,
        width: "100%",
        height: "100%",
        backgroundColor: theme.colors.surface0,
        paddingBottom: hostInsets.bottomClearance,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          paddingLeft: 14,
          paddingRight: headerPaddingRight,
          paddingVertical: 8,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
          backgroundColor: theme.colors.surface1,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            minWidth: 0,
            flexShrink: 1,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tr("返回 RepoWiki 首页", "Go to RepoWiki home")}
            onPress={() => {
              userNavigatedRef.current = true;
              setActiveRoot(undefined);
              setView("wiki");
            }}
            style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 0 }}
          >
            <RepoWikiLogo theme={theme} size={18} />
            <Text style={{ fontSize: 13.5, fontWeight: "600", color: theme.colors.foreground }}>
              RepoWiki
            </Text>
          </Pressable>
          {activeRoot && view === "wiki" ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tr("全部项目", "All Projects")}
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
                {tr("全部项目", "All Projects")}
              </Text>
            </Pressable>
          ) : null}
        </View>

        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            flexShrink: 0,
          }}
        >
          {rwikiStatus ? (
            !rwikiStatus.available ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={tr("安装 rwiki CLI", "Install rwiki CLI")}
                onPress={() => setInstallModalOpen(true)}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: theme.colors.statusWarning,
                  backgroundColor: theme.colors.surface2,
                }}
              >
                <Icon name="Download" size={12} color={theme.colors.statusWarning} />
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: "600",
                    color: theme.colors.statusWarning,
                  }}
                >
                  {tr("安装 rwiki", "Install rwiki")}
                </Text>
              </Pressable>
            ) : rwikiStatus.updateAvailable ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={tr(
                  `升级 rwiki 至 ${rwikiStatus.latestTag}`,
                  `Upgrade rwiki to ${rwikiStatus.latestTag}`,
                )}
                onPress={() => setInstallModalOpen(true)}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: theme.colors.statusSuccess,
                  backgroundColor: theme.colors.surface2,
                }}
              >
                <Icon name="ArrowUpCircle" size={12} color={theme.colors.statusSuccess} />
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: "600",
                    color: theme.colors.statusSuccess,
                  }}
                >
                  {tr(`升级 ${rwikiStatus.latestTag}`, `Upgrade ${rwikiStatus.latestTag}`)}
                </Text>
              </Pressable>
            ) : rwikiVersionShort ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={tr(
                  `rwiki ${rwikiVersionShort} 已是最新，点击查看环境设置`,
                  `rwiki ${rwikiVersionShort} is up to date; open settings`,
                )}
                onPress={() => {
                  userNavigatedRef.current = true;
                  setView("settings");
                }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  paddingHorizontal: 7,
                  paddingVertical: 3,
                  borderRadius: 6,
                  backgroundColor: theme.colors.surface2,
                }}
              >
                <Icon name="CheckCircle2" size={11} color={theme.colors.statusSuccess} />
                <Text style={{ fontSize: 11, color: theme.colors.foregroundMuted }}>
                  {rwikiVersionShort}
                </Text>
              </Pressable>
            ) : null
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              view === "settings" ? tr("返回", "Back") : tr("设置", "Settings")
            }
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
            <Icon
              name={view === "settings" ? "ArrowLeft" : "Settings"}
              size={14}
              color={theme.colors.foregroundMuted}
            />
            <Text style={{ fontSize: 12, color: theme.colors.foregroundMuted }}>
              {view === "settings" ? tr("返回", "Back") : tr("设置", "Settings")}
            </Text>
          </Pressable>

          {embedded && onRequestClose ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tr("关闭", "Close")}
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
          <View style={{ flex: 1, padding: compact ? 12 : 16, overflowY: "auto" as never }}>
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
            hideSettingsButton
            onOpenSettings={() => setView("settings")}
          />
        )}
      </View>

      <InstallRwikiConfirmModal
        open={installModalOpen}
        onOpenChange={setInstallModalOpen}
        theme={theme}
        pending={installMutation.isPending}
        isUpdate={Boolean(rwikiStatus?.available)}
        currentVersion={rwikiStatus?.version}
        latestVersion={rwikiStatus?.latestTag || rwikiStatus?.latestVersion}
        targetPath={rwikiStatus?.available ? rwikiStatus.path : undefined}
        onConfirm={() => installMutation.mutate()}
      />
    </View>
  );
}

export function RepoWikiApp({
  transport,
  initialTheme,
  embedded = false,
  initialView = "wiki",
  initialHostInsets,
  subscribeHostInsets,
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
          <RepoWikiShell
            embedded={embedded}
            initialView={initialView}
            initialHostInsets={initialHostInsets}
            subscribeHostInsets={subscribeHostInsets}
            onRequestClose={onRequestClose}
          />
        </ToastProvider>
      </PluginHostProvider>
    </QueryClientProvider>
  );
}
