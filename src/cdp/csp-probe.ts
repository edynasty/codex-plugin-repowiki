import type { CdpClient } from "./client";

export type ResolvedInjectMode = "iframe" | "shadow-binding" | "browser-fallback";

export interface CspProbeRawResult {
  metaCsps: string[];
  frameBlocked: boolean;
  styleBlocked: boolean;
}

export interface CspProbeDecision {
  mode: ResolvedInjectMode;
  reason: string;
}

function parseDirectives(policy: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const part of policy.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const tokens = trimmed.split(/\s+/);
    const name = tokens[0]!.toLowerCase();
    const values = tokens.slice(1);
    if (!map.has(name)) {
      map.set(name, values);
    }
  }
  return map;
}

function sourceListAllowsOrigin(sources: string[], origin: string): boolean {
  if (sources.length === 0) return false;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }

  for (const raw of sources) {
    const token = raw.toLowerCase();
    if (token === "'none'") return false;
    if (token === "*") return true;
    if (token === `${parsed.protocol}`) return true;
    if (token === `${parsed.protocol}//${parsed.host}`) return true;
    if (token === `${parsed.protocol}//${parsed.hostname}:*`) return true;
    if (token === `${parsed.protocol}//${parsed.hostname}`) {
      if (!parsed.port || parsed.port === "80" || parsed.port === "443") return true;
    }
    if (token === `${parsed.hostname}:${parsed.port}`) return true;
    if (token === `${parsed.hostname}:*`) return true;
  }
  return false;
}

function sourceListAllowsInlineStyle(sources: string[]): boolean {
  if (sources.length === 0) return false;
  for (const raw of sources) {
    const token = raw.toLowerCase();
    if (token === "'none'") return false;
    if (token === "'unsafe-inline'") return true;
  }
  return false;
}

export function evaluateCspDecision(
  raw: CspProbeRawResult,
  daemonOrigin: string,
): CspProbeDecision {
  let frameBlocked = Boolean(raw.frameBlocked);
  let styleBlocked = Boolean(raw.styleBlocked);

  for (const policy of raw.metaCsps ?? []) {
    if (!policy || typeof policy !== "string") continue;
    const directives = parseDirectives(policy);

    const frameDirective =
      directives.get("frame-src") ??
      directives.get("child-src") ??
      directives.get("default-src");
    if (frameDirective && !sourceListAllowsOrigin(frameDirective, daemonOrigin)) {
      frameBlocked = true;
    }

    const styleDirective =
      directives.get("style-src-elem") ??
      directives.get("style-src") ??
      directives.get("default-src");
    if (styleDirective && !sourceListAllowsInlineStyle(styleDirective)) {
      styleBlocked = true;
    }
  }

  if (!frameBlocked) {
    return {
      mode: "iframe",
      reason: "Renderer CSP allows framing local daemon origin",
    };
  }

  if (!styleBlocked) {
    return {
      mode: "shadow-binding",
      reason:
        "Renderer CSP blocks local iframe framing, but permits inline styles for Shadow DOM + Runtime.addBinding",
    };
  }

  return {
    mode: "browser-fallback",
    reason:
      "Renderer CSP blocks both local iframe framing and inline styles; falling back to external browser without modifying CSP",
  };
}

/**
 * Strictly read-only CSP probe evaluated inside the renderer page.
 * NEVER calls Page.setBypassCSP, Fetch.*, or rewrites any CSP headers.
 */
export async function probeCspMode(
  cdp: CdpClient,
  daemonOrigin: string,
): Promise<CspProbeDecision> {
  const probeExpression = `
    (async function __codexRepoWikiCspProbe() {
      const origin = ${JSON.stringify(daemonOrigin)};
      const metaCsps = Array.from(
        document.querySelectorAll('meta[http-equiv="Content-Security-Policy" i]')
      ).map((el) => el.getAttribute('content') || '').filter(Boolean);

      let styleBlocked = false;
      let frameBlocked = false;

      const onViolation = (ev) => {
        const dir = String(ev.effectiveDirective || ev.violatedDirective || '').toLowerCase();
        if (dir.startsWith('style-src')) styleBlocked = true;
        if (dir.startsWith('frame-src') || dir.startsWith('child-src')) frameBlocked = true;
      };
      document.addEventListener('securitypolicyviolation', onViolation, true);

      try {
        const probeId = '__codex_rwiki_style_probe_' + Math.random().toString(36).slice(2);
        const styleEl = document.createElement('style');
        styleEl.setAttribute('data-codex-rwiki-probe', '1');
        styleEl.textContent = '#' + probeId + ' { color: rgb(1, 2, 3) !important; }';
        const div = document.createElement('div');
        div.id = probeId;
        div.style.display = 'none';
        (document.head || document.documentElement).appendChild(styleEl);
        (document.body || document.documentElement).appendChild(div);
        const computed = window.getComputedStyle(div).color;
        if (computed !== 'rgb(1, 2, 3)') {
          styleBlocked = true;
        }
        styleEl.remove();
        div.remove();
      } catch {
        styleBlocked = true;
      }

      try {
        await new Promise((resolve) => {
          const iframe = document.createElement('iframe');
          iframe.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-9999px;top:-9999px;';
          iframe.setAttribute('data-codex-rwiki-probe', '1');
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            try { iframe.remove(); } catch {}
            resolve(undefined);
          };
          const timer = setTimeout(finish, 300);
          iframe.addEventListener('load', () => { clearTimeout(timer); finish(); }, { once: true });
          iframe.addEventListener('error', () => { clearTimeout(timer); finish(); }, { once: true });
          iframe.src = origin + '/';
          (document.body || document.documentElement).appendChild(iframe);
        });
      } catch {
        frameBlocked = true;
      }

      document.removeEventListener('securitypolicyviolation', onViolation, true);
      return { metaCsps, frameBlocked, styleBlocked };
    })()
  `;

  try {
    const res = await cdp.send("Runtime.evaluate", {
      expression: probeExpression,
      awaitPromise: true,
      returnByValue: true,
    });
    const value = (res.result as { value?: Partial<CspProbeRawResult> } | undefined)?.value;
    if (!value || typeof value !== "object") {
      return {
        mode: "browser-fallback",
        reason: "Unable to read CSP probe result from renderer",
      };
    }
    return evaluateCspDecision(
      {
        metaCsps: Array.isArray(value.metaCsps) ? value.metaCsps : [],
        frameBlocked: Boolean(value.frameBlocked),
        styleBlocked: Boolean(value.styleBlocked),
      },
      daemonOrigin,
    );
  } catch (err) {
    return {
      mode: "browser-fallback",
      reason: `CSP probe failed (${err instanceof Error ? err.message : String(err)})`,
    };
  }
}
