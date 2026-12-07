/**
 * Isolated DOM selector heuristics & theme variable readers for Codex / ChatGPT Desktop.
 * Kept in one dedicated file so upstream DOM updates only require touching this module.
 */

export const CODEX_NAV_RAIL_SELECTORS = [
  'nav[class*="group/sidebar-rail"]',
  '[data-testid="left-rail"]',
  'nav[aria-label*="应用导航"]',
  'nav[aria-label*="App navigation" i]',
] as const;

export const CODEX_NAV_LIST_SELECTORS = [
  'nav[class*="group/sidebar-rail"] [class*="group/nav-list"]',
  '[class*="group/nav-list"]',
] as const;

export const CODEX_SIDEBAR_SELECTORS = [
  'aside[aria-label*="Sidebar" i]',
  'nav[aria-label*="Sidebar" i]',
  '[data-testid*="sidebar" i]',
  "aside",
  "nav",
] as const;

export const CODEX_ACTIVE_PROJECT_SELECTORS = [
  '[data-testid*="project" i][aria-current="page"]',
  '[data-testid*="workspace" i][aria-selected="true"]',
  '[data-project-path]',
  '[data-path]',
] as const;

export function buildSelectorsSnippet(): string {
  return `
    const NAV_RAIL_SELECTORS = ${JSON.stringify(CODEX_NAV_RAIL_SELECTORS)};
    const NAV_LIST_SELECTORS = ${JSON.stringify(CODEX_NAV_LIST_SELECTORS)};
    const SIDEBAR_SELECTORS = ${JSON.stringify(CODEX_SIDEBAR_SELECTORS)};
    const ACTIVE_PROJECT_SELECTORS = ${JSON.stringify(CODEX_ACTIVE_PROJECT_SELECTORS)};

    function findNavRailElement() {
      for (const sel of NAV_RAIL_SELECTORS) {
        const el = document.querySelector(sel);
        if (!(el instanceof HTMLElement)) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width >= 36 && rect.width <= 84 && rect.height >= 260 && rect.left <= 16) {
          return el;
        }
      }
      return null;
    }

    function findNavRailList() {
      for (const sel of NAV_LIST_SELECTORS) {
        const el = document.querySelector(sel);
        if (!(el instanceof HTMLElement)) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width >= 32 && rect.width <= 80 && rect.height >= 160 && rect.left <= 24) {
          return el;
        }
      }
      const rail = findNavRailElement();
      if (rail) {
        const firstBtn = rail.querySelector('button');
        if (firstBtn && firstBtn.parentElement instanceof HTMLElement) {
          return firstBtn.parentElement;
        }
      }
      return null;
    }

    function findSidebarElement() {
      for (const sel of SIDEBAR_SELECTORS) {
        const candidates = document.querySelectorAll(sel);
        for (const el of candidates) {
          if (!(el instanceof HTMLElement)) continue;
          const cs = window.getComputedStyle(el);
          // Never append a button into a horizontal flex shell (e.g. aside.app-shell-left-panel).
          if (cs.display.includes('flex') && cs.flexDirection.startsWith('row')) continue;
          const rect = el.getBoundingClientRect();
          if (rect.width >= 160 && rect.width <= 420 && rect.height >= 260 && rect.left <= 72) {
            return el;
          }
        }
      }
      return null;
    }

    function findLeftPanelElement() {
      const appLeftPanel = document.querySelector('aside.app-shell-left-panel');
      if (appLeftPanel instanceof HTMLElement) {
        const rect = appLeftPanel.getBoundingClientRect();
        if (rect.width >= 36 && rect.height >= 260) {
          return appLeftPanel;
        }
      }
      return findSidebarElement() || findNavRailElement();
    }

    function findClickDismissContainer() {
      return findLeftPanelElement();
    }

    function getOverlayBounds() {
      const panel = findLeftPanelElement();
      if (panel) {
        const rect = panel.getBoundingClientRect();
        const maxLeft = Math.round(window.innerWidth * 0.6);
        if (rect.right >= 36 && rect.right <= maxLeft) {
          return {
            left: Math.round(rect.right),
            top: Math.max(0, Math.round(rect.top)),
          };
        }
      }
      const rail = findNavRailElement();
      if (rail) {
        const rect = rail.getBoundingClientRect();
        if (rect.right >= 36 && rect.right <= 120) {
          return {
            left: Math.round(rect.right),
            top: Math.max(0, Math.round(rect.top)),
          };
        }
      }
      return { left: 0, top: 0 };
    }

    function readActiveProjectHint() {
      for (const sel of ACTIVE_PROJECT_SELECTORS) {
        const el = document.querySelector(sel);
        if (!el) continue;
        const dataPath = el.getAttribute('data-project-path') || el.getAttribute('data-path');
        if (dataPath && dataPath.trim()) return dataPath.trim();
        const text = (el.textContent || '').trim();
        if (text && text.length > 0 && text.length < 180) return text;
      }
      return null;
    }

    function readHostTheme() {
      const root = document.documentElement;
      const body = document.body || root;
      const rootStyle = window.getComputedStyle(root);
      const bodyStyle = window.getComputedStyle(body);

      let mode = null;
      const dataTheme = (root.getAttribute('data-theme') || '').toLowerCase();
      if (dataTheme === 'light' || root.classList.contains('light')) {
        mode = 'light';
      } else if (dataTheme === 'dark' || root.classList.contains('dark')) {
        mode = 'dark';
      } else if (rootStyle.colorScheme === 'light' || rootStyle.colorScheme === 'dark') {
        mode = rootStyle.colorScheme;
      }

      if (!mode) {
        const bg = bodyStyle.backgroundColor || rootStyle.backgroundColor || '';
        const rgba = bg.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?/i);
        if (rgba && (rgba[4] === undefined || Number(rgba[4]) > 0.1)) {
          const r = Number(rgba[1]);
          const g = Number(rgba[2]);
          const b = Number(rgba[3]);
          const luma = 0.2126 * r + 0.7152 * g + 0.722 * b;
          mode = luma > 140 ? 'light' : 'dark';
        }
      }

      if (!mode) {
        mode = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches
          ? 'light'
          : 'dark';
      }

      const vars = {};
      const varNames = [
        '--bg-primary',
        '--bg-secondary',
        '--surface-primary',
        '--surface-secondary',
        '--text-primary',
        '--text-secondary',
        '--border-light',
        '--border-medium',
        '--accent-primary',
      ];
      for (const name of varNames) {
        const val = rootStyle.getPropertyValue(name).trim();
        if (val) vars[name] = val;
      }
      return { mode, vars };
    }
  `;
}
