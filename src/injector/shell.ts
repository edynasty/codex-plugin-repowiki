import { buildSelectorsSnippet } from "./selectors";

export interface ShellScriptOptions {
  mode: "iframe" | "shadow-binding";
  daemonOrigin: string;
  daemonToken: string;
}

export function buildShellScript(opts: ShellScriptOptions): string {
  const iframeUrl = `${opts.daemonOrigin}/?token=${encodeURIComponent(opts.daemonToken)}&embedded=1`;

  return `
(function __codexRepoWikiShellBootstrap() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (typeof window.__codexRepoWikiShellTeardown === 'function') {
    try { window.__codexRepoWikiShellTeardown(); } catch {}
  }

  const MODE = ${JSON.stringify(opts.mode)};
  const DAEMON_ORIGIN = ${JSON.stringify(opts.daemonOrigin)};
  const IFRAME_URL = ${JSON.stringify(iframeUrl)};
  const BTN_ID = 'codex-repowiki-nav-btn';
  const OVERLAY_ID = 'codex-repowiki-overlay';

  ${buildSelectorsSnippet()}

  let isOpen = false;
  let overlayEl = null;
  let iframeEl = null;
  let shadowRootRef = null;
  let shadowHandle = null;
  let mountTimer = null;
  let observerAttachedToBody = false;
  let buttonKind = 'rail'; // 'rail' | 'sidebar' | 'floating'
  let resizeObserver = null;
  let observedPanel = null;

  function syncLeftPanelObserver() {
    if (typeof ResizeObserver === 'undefined') return;
    const panel = findLeftPanelElement();
    if (panel === observedPanel) return;
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    observedPanel = panel;
    if (panel) {
      resizeObserver = new ResizeObserver(() => {
        if (isOpen) applyOverlayPosition();
      });
      resizeObserver.observe(panel);
    }
  }

  function getContainingBlockOrigin(el) {
    if (!el || el.style.position === 'fixed') {
      return { left: 0, top: 0 };
    }
    if (el.offsetParent instanceof HTMLElement) {
      const r = el.offsetParent.getBoundingClientRect();
      return { left: Math.round(r.left), top: Math.round(r.top) };
    }
    let cur = el.parentElement;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      const pos = window.getComputedStyle(cur).position;
      if (pos && pos !== 'static') {
        const r = cur.getBoundingClientRect();
        return { left: Math.round(r.left), top: Math.round(r.top) };
      }
      cur = cur.parentElement;
    }
    return { left: 0, top: 0 };
  }

  function applyOverlayPosition() {
    if (!overlayEl) return;
    const bounds = getOverlayBounds();
    const origin = getContainingBlockOrigin(overlayEl);
    const relLeft = Math.max(0, bounds.left - origin.left);
    const relTop = Math.max(0, bounds.top - origin.top);
    const isLight = readHostTheme().mode === 'light';
    overlayEl.style.left = relLeft + 'px';
    overlayEl.style.top = relTop + 'px';
    overlayEl.style.background = isLight ? '#FFFFFF' : '#18181B';
    overlayEl.style.borderLeft = bounds.left > 0
      ? (isLight ? '1px solid rgba(0,0,0,0.08)' : '1px solid rgba(255,255,255,0.08)')
      : 'none';
    overlayEl.style.borderTop = bounds.top > 0
      ? (isLight ? '1px solid rgba(0,0,0,0.06)' : '1px solid rgba(255,255,255,0.06)')
      : 'none';
    overlayEl.style.borderTopLeftRadius = '0px';
    overlayEl.style.overflow = 'hidden';
  }

  function syncThemeOnly() {
    const theme = readHostTheme();
    if (MODE === 'iframe' && iframeEl && iframeEl.contentWindow) {
      try {
        iframeEl.contentWindow.postMessage(
          { type: 'codex-repowiki:theme', mode: theme.mode, vars: theme.vars },
          DAEMON_ORIGIN
        );
      } catch {}
    } else if (MODE === 'shadow-binding' && shadowHandle) {
      try {
        shadowHandle.setTheme(theme.mode, theme.vars);
      } catch {}
    }
  }

  function syncThemeAndProjectOnOpen() {
    const theme = readHostTheme();
    const hint = readActiveProjectHint();

    if (MODE === 'iframe' && iframeEl && iframeEl.contentWindow) {
      try {
        iframeEl.contentWindow.postMessage(
          { type: 'codex-repowiki:theme', mode: theme.mode, vars: theme.vars },
          DAEMON_ORIGIN
        );
        if (hint) {
          iframeEl.contentWindow.postMessage(
            { type: 'codex-repowiki:active-project', rootPath: hint },
            DAEMON_ORIGIN
          );
        }
      } catch {}
    } else if (MODE === 'shadow-binding' && shadowHandle) {
      try {
        shadowHandle.setTheme(theme.mode, theme.vars);
        if (hint) shadowHandle.setActiveProject(hint);
      } catch {}
    }
  }

  function resolveMountHost() {
    const appLeftPanel = document.querySelector('aside.app-shell-left-panel');
    if (
      appLeftPanel instanceof HTMLElement &&
      appLeftPanel.parentElement instanceof HTMLElement
    ) {
      const parent = appLeftPanel.parentElement;
      if (parent !== document.body && parent !== document.documentElement) {
        const parentRect = parent.getBoundingClientRect();
        if (
          parentRect.width >= window.innerWidth * 0.85 &&
          parentRect.height >= window.innerHeight * 0.7
        ) {
          return { mountHost: parent, dockedInShell: true };
        }
      }
    }
    return {
      mountHost: document.body || document.documentElement,
      dockedInShell: false,
    };
  }

  function ensureOverlayMounted() {
    if (overlayEl && document.contains(overlayEl)) return overlayEl;

    const { mountHost, dockedInShell } = resolveMountHost();

    overlayEl = document.createElement('div');
    overlayEl.id = OVERLAY_ID;
    overlayEl.style.cssText = dockedInShell
      ? 'position:absolute;top:0;right:0;bottom:0;left:0;z-index:35;display:none;background:#18181B;'
      : 'position:fixed;top:0;right:0;bottom:0;left:0;z-index:2147483000;display:none;background:#18181B;';

    if (MODE === 'iframe') {
      iframeEl = document.createElement('iframe');
      iframeEl.src = IFRAME_URL;
      iframeEl.title = 'RepoWiki';
      iframeEl.style.cssText = 'width:100%;height:100%;border:0;display:block;';
      iframeEl.addEventListener('load', () => {
        syncThemeAndProjectOnOpen();
      });
      overlayEl.appendChild(iframeEl);
    } else {
      const shadowHost = document.createElement('div');
      shadowHost.style.cssText = 'width:100%;height:100%;display:block;';
      overlayEl.appendChild(shadowHost);
      shadowRootRef = shadowHost.attachShadow({ mode: 'open' });
      const theme = readHostTheme();
      const hint = readActiveProjectHint();

      if (typeof window.__codexRepoWikiMountShadow === 'function') {
        shadowHandle = window.__codexRepoWikiMountShadow(shadowRootRef, {
          sendBinding: (payloadJson) => {
            if (typeof window.__codexRepoWikiCall === 'function') {
              window.__codexRepoWikiCall(payloadJson);
            }
          },
          initialMode: theme.mode,
          initialVars: theme.vars,
          initialRootPath: hint,
          onRequestClose: () => closeOverlay(),
        });
        window.__codexRepoWikiDeliver = (id, envelope) => {
          if (shadowHandle) shadowHandle.deliver(id, envelope);
        };
      }
    }

    mountHost.appendChild(overlayEl);
    applyOverlayPosition();
    syncLeftPanelObserver();
    return overlayEl;
  }

  function updateButtonState() {
    const btn = document.getElementById(BTN_ID);
    if (!btn) return;
    const isLight = readHostTheme().mode === 'light';
    btn.setAttribute('aria-pressed', isOpen ? 'true' : 'false');
    if (buttonKind === 'rail') {
      btn.style.background = isOpen
        ? (isLight ? 'rgba(0,0,0,0.10)' : 'rgba(255,255,255,0.14)')
        : 'transparent';
      btn.style.color = isOpen
        ? (isLight ? '#111827' : '#FFFFFF')
        : (isLight ? '#6B7280' : '#9CA3AF');
    } else {
      btn.style.background = isOpen ? 'rgba(16, 163, 127, 0.2)' : 'rgba(128, 128, 128, 0.14)';
      btn.style.borderColor = isOpen ? '#10A37F' : 'rgba(128, 128, 128, 0.28)';
    }
  }

  function openOverlay() {
    ensureOverlayMounted();
    isOpen = true;
    if (overlayEl) overlayEl.style.display = 'block';
    applyOverlayPosition();
    syncLeftPanelObserver();
    updateButtonState();
    syncThemeAndProjectOnOpen();
  }

  function closeOverlay() {
    isOpen = false;
    if (overlayEl) overlayEl.style.display = 'none';
    updateButtonState();
  }

  function toggleOverlay() {
    if (isOpen) closeOverlay();
    else openOverlay();
  }

  function createBookSvg() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '18');
    svg.setAttribute('height', '18');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.85');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    const p1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p1.setAttribute('d', 'M12 7v14');
    const p2 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p2.setAttribute(
      'd',
      'M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z'
    );
    svg.appendChild(p1);
    svg.appendChild(p2);
    return svg;
  }

  function createNavButton(kind) {
    buttonKind = kind;
    const btn = document.createElement('button');
    btn.id = BTN_ID;
    btn.type = 'button';
    btn.title = 'RepoWiki (Cmd/Ctrl+Shift+W)';
    btn.setAttribute('aria-label', 'RepoWiki');
    btn.setAttribute('aria-pressed', isOpen ? 'true' : 'false');

    if (kind === 'rail') {
      btn.style.cssText =
        'width:36px;height:36px;min-width:36px;min-height:36px;padding:0;margin:0 auto;border:0;border-radius:10px;background:transparent;color:#9CA3AF;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:background-color 120ms ease,color 120ms ease;flex-shrink:0;';
      btn.appendChild(createBookSvg());
      btn.addEventListener('mouseenter', () => {
        if (!isOpen) {
          const isLight = readHostTheme().mode === 'light';
          btn.style.background = isLight ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.08)';
          btn.style.color = isLight ? '#111827' : '#F3F4F6';
        }
      });
      btn.addEventListener('mouseleave', () => {
        updateButtonState();
      });
    } else if (kind === 'floating') {
      btn.style.cssText =
        'position:fixed;left:16px;bottom:16px;z-index:2147483001;padding:7px 12px;border-radius:999px;border:1px solid rgba(128,128,128,0.28);background:rgba(20,24,33,0.92);color:#F3F4F6;font-size:12px;font-weight:600;cursor:pointer;box-shadow:0 4px 16px rgba(0,0,0,0.3);display:inline-flex;align-items:center;gap:6px;';
      btn.appendChild(createBookSvg());
      const label = document.createElement('span');
      label.textContent = 'RepoWiki';
      btn.appendChild(label);
    } else {
      btn.style.cssText =
        'width:calc(100% - 16px);margin:8px;padding:8px 12px;border-radius:8px;border:1px solid rgba(128,128,128,0.28);background:rgba(128,128,128,0.14);color:inherit;font-size:13px;font-weight:600;cursor:pointer;text-align:left;display:flex;align-items:center;gap:8px;flex-shrink:0;';
      btn.appendChild(createBookSvg());
      const label = document.createElement('span');
      label.textContent = 'RepoWiki';
      btn.appendChild(label);
    }

    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      toggleOverlay();
    });
    return btn;
  }

  function mountNavButton() {
    if (!document.body) return;
    const existing = document.getElementById(BTN_ID);
    const navList = findNavRailList();

    if (navList) {
      if (existing && navList.contains(existing) && buttonKind === 'rail') {
        updateButtonState();
        return;
      }
      if (existing) existing.remove();
      const btn = createNavButton('rail');
      navList.appendChild(btn);
      updateButtonState();
      return;
    }

    const sidebar = findSidebarElement();
    if (sidebar) {
      if (existing && sidebar.contains(existing) && buttonKind === 'sidebar') {
        updateButtonState();
        return;
      }
      if (existing) existing.remove();
      const btn = createNavButton('sidebar');
      sidebar.appendChild(btn);
      updateButtonState();
      return;
    }

    if (!existing) {
      const pill = createNavButton('floating');
      document.body.appendChild(pill);
      updateButtonState();
    }
  }

  function scheduleMount() {
    if (mountTimer) clearTimeout(mountTimer);
    mountTimer = setTimeout(() => {
      mountTimer = null;
      mountNavButton();
      if (isOpen) {
        syncLeftPanelObserver();
        applyOverlayPosition();
        syncThemeOnly();
      }
    }, 150);
  }

  const onShortcutKeyDown = (ev) => {
    if ((ev.metaKey || ev.ctrlKey) && ev.shiftKey && String(ev.key || '').toLowerCase() === 'w') {
      ev.preventDefault();
      toggleOverlay();
    }
  };

  // Bubble-phase Escape handler so open Modals or focused inputs inside Shadow DOM handle Escape first.
  const onEscapeKeyDown = (ev) => {
    if (ev.key !== 'Escape' || !isOpen || ev.defaultPrevented) return;
    if (shadowRootRef && shadowRootRef.querySelector('[role="dialog"]')) {
      return;
    }
    const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
    for (const node of path) {
      if (node instanceof HTMLElement) {
        const tag = node.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || node.isContentEditable) {
          return;
        }
        if (node.getAttribute('role') === 'dialog') {
          return;
        }
      }
    }
    ev.preventDefault();
    closeOverlay();
  };

  const onDocumentClick = (ev) => {
    if (!isOpen) return;
    const target = ev.target;
    if (!(target instanceof Node)) return;
    const btn = document.getElementById(BTN_ID);
    if (btn && (btn === target || btn.contains(target))) return;
    if (overlayEl && overlayEl.contains(target)) return;
    const navContainer = findClickDismissContainer();
    if (navContainer && navContainer.contains(target)) {
      const targetEl = target instanceof Element ? target : target.parentElement;
      if (targetEl && targetEl.closest('[role="separator"], [data-panel-resize-handle-id], [data-resize-handle]')) {
        return;
      }
      if (
        targetEl &&
        targetEl.closest('a, button, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="treeitem"], [role="option"]')
      ) {
        closeOverlay();
      }
    }
  };

  const onMessage = (ev) => {
    if (ev.origin !== DAEMON_ORIGIN) return;
    const data = ev.data;
    if (data && typeof data === 'object' && data.type === 'codex-repowiki:close') {
      closeOverlay();
    }
  };

  const onResize = () => {
    if (isOpen) applyOverlayPosition();
  };

  const observer = new MutationObserver(() => {
    if (!observerAttachedToBody && document.body) {
      observer.disconnect();
      observer.observe(document.body, { childList: true, subtree: true });
      observerAttachedToBody = true;
    }
    scheduleMount();
  });

  function attachObserverAndMount() {
    if (document.body) {
      if (!observerAttachedToBody) {
        observer.disconnect();
        observer.observe(document.body, { childList: true, subtree: true });
        observerAttachedToBody = true;
      }
      mountNavButton();
    } else if (document.documentElement) {
      observer.observe(document.documentElement, { childList: true, subtree: true });
    }
  }

  const onDomReady = () => {
    attachObserverAndMount();
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', onDomReady, { once: true });
  }
  attachObserverAndMount();

  window.addEventListener('keydown', onShortcutKeyDown, true);
  window.addEventListener('keydown', onEscapeKeyDown, false);
  document.addEventListener('click', onDocumentClick, true);
  window.addEventListener('message', onMessage);
  window.addEventListener('resize', onResize);

  window.__codexRepoWikiShellInstalled = true;
  window.__codexRepoWikiToggle = toggleOverlay;
  window.__codexRepoWikiShellTeardown = () => {
    if (mountTimer) clearTimeout(mountTimer);
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
      observedPanel = null;
    }
    observer.disconnect();
    document.removeEventListener('DOMContentLoaded', onDomReady);
    window.removeEventListener('keydown', onShortcutKeyDown, true);
    window.removeEventListener('keydown', onEscapeKeyDown, false);
    document.removeEventListener('click', onDocumentClick, true);
    window.removeEventListener('message', onMessage);
    window.removeEventListener('resize', onResize);
    if (shadowHandle) {
      try { shadowHandle.unmount(); } catch {}
      shadowHandle = null;
    }
    shadowRootRef = null;
    const btn = document.getElementById(BTN_ID);
    if (btn) btn.remove();
    if (overlayEl) {
      overlayEl.remove();
      overlayEl = null;
    }
    iframeEl = null;
    window.__codexRepoWikiShellInstalled = false;
  };
})();
`;
}
