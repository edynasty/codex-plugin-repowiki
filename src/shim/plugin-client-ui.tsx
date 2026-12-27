import React, {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useMemo,
  useState,
} from "react";
import { createPortal } from "react-dom";
import * as LucideIcons from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Pressable,
  ScrollView as RNScrollView,
  Text,
  TextInput as RNTextInput,
  View,
} from "react-native";
import { usePluginHost } from "./plugin-client";

// ---------------------------------------------------------------------------
// Toast Provider & Hook
// ---------------------------------------------------------------------------

type ToastVariant = "info" | "success" | "warning" | "error";

interface ToastItem {
  id: number;
  message: string;
  variant: ToastVariant;
}

interface ToastApi {
  show: (message: string, opts?: { variant?: ToastVariant }) => void;
  error: (message: string) => void;
  success: (message: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const { theme, portalContainer } = usePluginHost();
  const [items, setItems] = useState<ToastItem[]>([]);

  const push = useCallback(
    (message: string, variant: ToastVariant = "info") => {
      const id = Date.now() + Math.floor(Math.random() * 1000);
      setItems((prev) => [...prev.slice(-3), { id, message, variant }]);
      setTimeout(() => {
        setItems((prev) => prev.filter((item) => item.id !== id));
      }, 3200);
    },
    [],
  );

  const api = useMemo<ToastApi>(
    () => ({
      show: (msg, opts) => push(msg, opts?.variant ?? "info"),
      error: (msg) => push(msg, "error"),
      success: (msg) => push(msg, "success"),
    }),
    [push],
  );

  const target =
    portalContainer instanceof HTMLElement
      ? portalContainer
      : typeof document !== "undefined"
        ? document.body
        : null;

  return (
    <ToastContext.Provider value={api}>
      {children}
      {target && items.length > 0
        ? createPortal(
            <div
              style={{
                position: "fixed",
                right: 16,
                bottom: 16,
                zIndex: 999999,
                display: "flex",
                flexDirection: "column",
                gap: 8,
                pointerEvents: "none",
              }}
            >
              {items.map((item) => {
                const accent =
                  item.variant === "success"
                    ? theme.colors.statusSuccess
                    : item.variant === "warning"
                      ? theme.colors.statusWarning
                      : item.variant === "error"
                        ? theme.colors.statusDanger
                        : theme.colors.accent;
                return (
                  <div
                    key={item.id}
                    style={{
                      backgroundColor: theme.colors.surface1,
                      color: theme.colors.foreground,
                      border: `1px solid ${accent}`,
                      borderRadius: 8,
                      padding: "8px 12px",
                      fontSize: 12.5,
                      boxShadow: "0 6px 20px rgba(0,0,0,0.28)",
                      maxWidth: 360,
                    }}
                  >
                    {item.message}
                  </div>
                );
              })}
            </div>,
            target,
          )
        : null}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (ctx) return ctx;
  return {
    show: () => {},
    error: () => {},
    success: () => {},
  };
}

// ---------------------------------------------------------------------------
// Clipboard
// ---------------------------------------------------------------------------

export async function copyText(text: string): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  if (typeof document !== "undefined") {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
  }
}

// ---------------------------------------------------------------------------
// Icon
// ---------------------------------------------------------------------------

export function Icon({
  name,
  size = 16,
  color,
}: {
  name: string;
  size?: number;
  color?: string;
}) {
  const iconsRecord = LucideIcons as unknown as Record<
    string,
    React.ComponentType<{ size?: number; color?: string; strokeWidth?: number }>
  >;
  const Comp = iconsRecord[name] || LucideIcons.Circle;
  return <Comp size={size} color={color} strokeWidth={1.8} />;
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

export function Loading({ label }: { label?: string; size?: "small" | "large" }) {
  const { theme } = usePluginHost();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, padding: 8 }}>
      <Icon name="Loader" size={14} color={theme.colors.accent} />
      {label ? (
        <Text style={{ fontSize: 12, color: theme.colors.foregroundMuted }}>{label}</Text>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// ScrollView & TextInput re-exports
// ---------------------------------------------------------------------------

export const ScrollView = RNScrollView;
export const TextInput = RNTextInput;

// ---------------------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------------------

export function Markdown({ children }: { children: string }) {
  const { theme } = usePluginHost();
  return (
    <div
      style={{
        color: theme.colors.foreground,
        fontSize: 13.5,
        lineHeight: 1.65,
        wordBreak: "break-word",
      }}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          code({ className, children: codeChildren, ...props }) {
            const isBlock = Boolean(className) || String(codeChildren).includes("\n");
            if (!isBlock) {
              return (
                <code
                  style={{
                    backgroundColor: theme.colors.surface2,
                    borderRadius: 4,
                    padding: "1px 5px",
                    fontSize: "0.9em",
                    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                  }}
                  {...props}
                >
                  {codeChildren}
                </code>
              );
            }
            return (
              <pre
                style={{
                  backgroundColor: theme.colors.surface1,
                  border: `1px solid ${theme.colors.border}`,
                  borderRadius: 8,
                  padding: "10px 12px",
                  overflowX: "auto",
                  fontSize: 12,
                  lineHeight: 1.5,
                  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                }}
              >
                <code {...props}>{codeChildren}</code>
              </pre>
            );
          },
          a({ href, children: linkChildren }) {
            return (
              <a
                href={href}
                target="_blank"
                rel="noreferrer"
                style={{ color: theme.colors.accent, textDecoration: "underline" }}
              >
                {linkChildren}
              </a>
            );
          },
          table({ children: tableChildren }) {
            return (
              <div style={{ overflowX: "auto", margin: "10px 0" }}>
                <table
                  style={{
                    borderCollapse: "collapse",
                    width: "100%",
                    fontSize: 12.5,
                    border: `1px solid ${theme.colors.border}`,
                  }}
                >
                  {tableChildren}
                </table>
              </div>
            );
          },
          th({ children: thChildren }) {
            return (
              <th
                style={{
                  textAlign: "left",
                  padding: "6px 10px",
                  backgroundColor: theme.colors.surface1,
                  border: `1px solid ${theme.colors.border}`,
                }}
              >
                {thChildren}
              </th>
            );
          },
          td({ children: tdChildren }) {
            return (
              <td
                style={{
                  padding: "6px 10px",
                  border: `1px solid ${theme.colors.border}`,
                }}
              >
                {tdChildren}
              </td>
            );
          },
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Modal (with Modal.Content)
// ---------------------------------------------------------------------------

interface ModalProps {
  visible?: boolean;
  open?: boolean;
  title?: string;
  onClose?: () => void;
  onDismiss?: () => void;
  onOpenChange?: (open: boolean) => void;
  children: React.ReactNode;
}

function ModalBase({
  visible,
  open,
  title,
  onClose,
  onDismiss,
  onOpenChange,
  children,
}: ModalProps) {
  const { theme, portalContainer } = usePluginHost();
  const isOpen = visible ?? open ?? true;
  const close = onClose ?? onDismiss ?? (onOpenChange ? () => onOpenChange(false) : undefined);

  useEffect(() => {
    if (!isOpen || !close || typeof window === "undefined") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, close]);

  if (!isOpen) return null;

  const target =
    portalContainer instanceof HTMLElement
      ? portalContainer
      : typeof document !== "undefined"
        ? document.body
        : null;
  if (!target) return null;

  return createPortal(
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 99999,
        backgroundColor: "rgba(0,0,0,0.55)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close?.();
      }}
    >
      <div
        style={{
          width: "min(680px, 94vw)",
          maxHeight: "88vh",
          display: "flex",
          flexDirection: "column",
          backgroundColor: theme.colors.surface0,
          border: `1px solid ${theme.colors.border}`,
          borderRadius: 12,
          overflow: "hidden",
          boxShadow: "0 16px 48px rgba(0,0,0,0.45)",
        }}
      >
        {title ? (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "12px 16px",
              borderBottom: `1px solid ${theme.colors.border}`,
            }}
          >
            <span style={{ fontSize: 14, fontWeight: 600, color: theme.colors.foreground }}>
              {title}
            </span>
            {close ? (
              <button
                type="button"
                onClick={close}
                style={{
                  background: "transparent",
                  border: "none",
                  cursor: "pointer",
                  color: theme.colors.foregroundMuted,
                  padding: 4,
                  display: "flex",
                }}
              >
                <Icon name="X" size={16} color={theme.colors.foregroundMuted} />
              </button>
            ) : null}
          </div>
        ) : null}
        <div style={{ overflowY: "auto", padding: 16 }}>{children}</div>
      </div>
    </div>,
    target,
  );
}

function ModalContent({
  children,
  scrollable,
  style,
}: {
  children: React.ReactNode;
  scrollable?: boolean;
  style?: unknown;
  contentContainerStyle?: unknown;
}) {
  return (
    <View
      style={
        scrollable === false
          ? [{ minHeight: 0 }, style as any]
          : [{ gap: 10 }, style as any]
      }
    >
      {children}
    </View>
  );
}

export const Modal = Object.assign(ModalBase, {
  Content: ModalContent,
});

// ---------------------------------------------------------------------------
// SidebarRow
// ---------------------------------------------------------------------------

export function SidebarRow({
  label,
  title,
  icon,
  active,
  onPress,
}: {
  label?: string;
  title?: string;
  icon?: string;
  active?: boolean;
  onPress?: () => void;
}) {
  const { theme } = usePluginHost();
  return (
    <Pressable
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderRadius: 8,
        backgroundColor: active ? theme.colors.surface2 : "transparent",
      }}
    >
      {icon ? <Icon name={icon} size={15} color={theme.colors.foregroundMuted} /> : null}
      <Text style={{ fontSize: 13, color: theme.colors.foreground }}>
        {label || title}
      </Text>
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Settings primitives
// ---------------------------------------------------------------------------

export function SettingsSection({
  title,
  description,
  children,
}: {
  title?: string;
  description?: string;
  children: React.ReactNode;
}) {
  const { theme } = usePluginHost();
  return (
    <View style={{ gap: 8, marginBottom: 18 }}>
      {title ? (
        <Text style={{ fontSize: 13, fontWeight: "600", color: theme.colors.foreground }}>
          {title}
        </Text>
      ) : null}
      {description ? (
        <Text style={{ fontSize: 12, color: theme.colors.foregroundMuted }}>
          {description}
        </Text>
      ) : null}
      {children}
    </View>
  );
}

export function SettingsCard({ children }: { children: React.ReactNode }) {
  const { theme } = usePluginHost();
  return (
    <View
      style={{
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: 10,
        padding: 12,
        gap: 12,
      }}
    >
      {children}
    </View>
  );
}

export function SettingsRow({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string | null;
  children?: React.ReactNode;
}) {
  const { theme } = usePluginHost();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
      }}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontSize: 13, fontWeight: "500", color: theme.colors.foreground }}>
          {label}
        </Text>
        {hint ? (
          <Text style={{ fontSize: 11.5, color: theme.colors.foregroundMuted }}>
            {hint}
          </Text>
        ) : null}
        {error ? (
          <Text style={{ fontSize: 11.5, color: theme.colors.statusDanger }}>
            {error}
          </Text>
        ) : null}
      </View>
      {children}
    </View>
  );
}

export interface SettingsInputHandle {
  replaceText: (next: string) => void;
}

export const SettingsInput = forwardRef<
  SettingsInputHandle,
  {
    label: string;
    hint?: string;
    error?: string;
    initialValue?: string;
    value?: string;
    placeholder?: string;
    secureTextEntry?: boolean;
    keyboardType?: string;
    disabled?: boolean;
    onChangeText?: (value: string) => void;
  }
>(function SettingsInputInner(
  {
    label,
    hint,
    error,
    initialValue = "",
    value,
    placeholder,
    secureTextEntry,
    disabled,
    onChangeText,
  },
  ref,
) {
  const { theme } = usePluginHost();
  const [text, setText] = useState(value ?? initialValue);

  useEffect(() => {
    if (value !== undefined) setText(value);
  }, [value]);

  useEffect(() => {
    if (value === undefined) setText(initialValue);
  }, [initialValue, value]);

  useImperativeHandle(ref, () => ({
    replaceText(next: string) {
      setText(next);
    },
  }));

  return (
    <View style={{ gap: 5 }}>
      <Text style={{ fontSize: 13, fontWeight: "500", color: theme.colors.foreground }}>
        {label}
      </Text>
      {hint ? (
        <Text style={{ fontSize: 11.5, color: theme.colors.foregroundMuted }}>
          {hint}
        </Text>
      ) : null}
      <input
        type={secureTextEntry ? "password" : "text"}
        value={text}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => {
          setText(e.target.value);
          onChangeText?.(e.target.value);
        }}
        style={{
          width: "100%",
          boxSizing: "border-box",
          padding: "7px 10px",
          borderRadius: 7,
          border: `1px solid ${theme.colors.border}`,
          backgroundColor: theme.colors.surface0,
          color: theme.colors.foreground,
          fontSize: 12.5,
          outline: "none",
        }}
      />
      {error ? (
        <Text style={{ fontSize: 11.5, color: theme.colors.statusDanger }}>{error}</Text>
      ) : null}
    </View>
  );
});

export function SettingsSelect<T extends string>({
  label,
  hint,
  error,
  value,
  options,
  disabled,
  onChange,
  onValueChange,
}: {
  label: string;
  hint?: string;
  error?: string;
  value: T;
  options: readonly { label: string; value: T }[];
  disabled?: boolean;
  onChange?: (val: T) => void;
  onValueChange?: (val: T) => void;
}) {
  const { theme } = usePluginHost();
  const handle = onChange ?? onValueChange;
  return (
    <SettingsRow label={label} hint={hint} error={error}>
      <select
        value={value}
        disabled={disabled}
        onChange={(e) => handle?.(e.target.value as T)}
        style={{
          padding: "6px 10px",
          borderRadius: 7,
          border: `1px solid ${theme.colors.border}`,
          backgroundColor: theme.colors.surface0,
          color: theme.colors.foreground,
          fontSize: 12.5,
          minWidth: 160,
        }}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </SettingsRow>
  );
}

export function SettingsSwitch({
  label,
  hint,
  value,
  disabled,
  onChange,
  onValueChange,
}: {
  label: string;
  hint?: string;
  value: boolean;
  disabled?: boolean;
  onChange?: (val: boolean) => void;
  onValueChange?: (val: boolean) => void;
}) {
  const { theme } = usePluginHost();
  const handle = onChange ?? onValueChange;
  return (
    <SettingsRow label={label} hint={hint}>
      <button
        type="button"
        role="switch"
        aria-checked={value}
        disabled={disabled}
        onClick={() => handle?.(!value)}
        style={{
          width: 40,
          height: 22,
          borderRadius: 11,
          border: "none",
          cursor: disabled ? "not-allowed" : "pointer",
          backgroundColor: value ? theme.colors.accent : theme.colors.surface2,
          position: "relative",
          transition: "background-color 120ms ease",
          flexShrink: 0,
        }}
      >
        <span
          style={{
            position: "absolute",
            top: 3,
            left: value ? 21 : 3,
            width: 16,
            height: 16,
            borderRadius: "50%",
            backgroundColor: "#ffffff",
            transition: "left 120ms ease",
          }}
        />
      </button>
    </SettingsRow>
  );
}

export function SettingsAction({
  label,
  hint,
  actionLabel,
  disabled,
  loading,
  variant,
  onPress,
  onAction,
}: {
  label: string;
  hint?: string;
  actionLabel: string;
  disabled?: boolean;
  loading?: boolean;
  variant?: "primary" | "secondary" | "danger";
  onPress?: () => void;
  onAction?: () => void;
}) {
  const { theme } = usePluginHost();
  const handle = onPress ?? onAction;
  const bg =
    variant === "danger"
      ? theme.colors.statusDanger
      : variant === "primary"
        ? theme.colors.accent
        : theme.colors.surface2;
  const fg =
    variant === "danger" || variant === "primary"
      ? theme.colors.accentForeground
      : theme.colors.foreground;

  return (
    <SettingsRow label={label} hint={hint}>
      <button
        type="button"
        disabled={disabled || loading}
        onClick={handle}
        style={{
          padding: "6px 12px",
          borderRadius: 7,
          border: `1px solid ${theme.colors.border}`,
          backgroundColor: bg,
          color: fg,
          fontSize: 12.5,
          fontWeight: 500,
          cursor: disabled || loading ? "not-allowed" : "pointer",
          opacity: disabled || loading ? 0.6 : 1,
          whiteSpace: "nowrap",
        }}
      >
        {actionLabel}
      </button>
    </SettingsRow>
  );
}

// ---------------------------------------------------------------------------
// ExternalLink (safe http/https link, supports MCP App openLink hook)
// ---------------------------------------------------------------------------

function isSafeExternalHref(href: string): boolean {
  try {
    const u = new URL(href);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export function ExternalLink({
  href,
  accessibilityLabel,
  style,
  children,
}: {
  href: string;
  accessibilityLabel?: string;
  style?: React.CSSProperties | Record<string, unknown>;
  children: React.ReactNode;
}) {
  const safe = isSafeExternalHref(href);
  if (!safe) {
    return <span style={style as React.CSSProperties}>{children}</span>;
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={accessibilityLabel}
      onClick={(e) => {
        const opener = (
          globalThis as { __repowikiOpenExternalLink?: (url: string) => boolean | void }
        ).__repowikiOpenExternalLink;
        if (typeof opener === "function") {
          e.preventDefault();
          opener(href);
        }
      }}
      style={{
        textDecoration: "none",
        cursor: "pointer",
        display: "inline-flex",
        alignItems: "center",
        ...(style as React.CSSProperties),
      }}
    >
      {children}
    </a>
  );
}
