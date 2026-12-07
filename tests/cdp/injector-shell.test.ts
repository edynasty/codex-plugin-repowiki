import { describe, expect, it } from "vitest";
import vm from "node:vm";
import { buildShellScript } from "../../src/injector/shell";

type Rect = { left: number; top: number; width: number; height: number; right: number; bottom: number };

function makeRect(left: number, top: number, width: number, height: number): Rect {
  return { left, top, width, height, right: left + width, bottom: top + height };
}

function createFakeDom(opts: {
  parentPosition: "relative" | "static";
  parentRect: Rect;
  asideRect: Rect;
}) {
  class FakeNode {
    parentElement: FakeElement | null = null;
    children: FakeElement[] = [];

    contains(other: unknown): boolean {
      let cur = other as FakeNode | null;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentElement;
      }
      return false;
    }
  }

  class FakeElement extends FakeNode {
    tagName: string;
    id = "";
    className = "";
    classList = {
      contains: (cls: string) => this.className.split(/\s+/).includes(cls),
    };
    type = "";
    title = "";
    textContent = "";
    attrs = new Map<string, string>();
    style: Record<string, string> & { cssText?: string } = {};
    rect: Rect = makeRect(0, 0, 0, 0);
    computedPosition = "static";
    computedDisplay = "block";
    computedFlexDirection = "column";
    listeners = new Map<string, Array<(ev: unknown) => void>>();
    shadowRoot: FakeElement | null = null;

    constructor(tagName: string) {
      super();
      this.tagName = tagName.toUpperCase();
      const self = this;
      this.style = new Proxy(
        {} as Record<string, string>,
        {
          set(target, prop, value) {
            if (prop === "cssText" && typeof value === "string") {
              for (const k of Object.keys(target)) delete target[k];
              for (const decl of value.split(";")) {
                const idx = decl.indexOf(":");
                if (idx === -1) continue;
                const key = decl
                  .slice(0, idx)
                  .trim()
                  .replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
                const val = decl.slice(idx + 1).trim();
                target[key] = val;
              }
              return true;
            }
            target[String(prop)] = String(value);
            return true;
          },
          get(target, prop) {
            return target[String(prop)] ?? "";
          },
        }
      );
      void self;
    }

    get offsetParent(): FakeElement | null {
      if (this.style.display === "none") return null;
      let cur = this.parentElement;
      while (cur && cur !== body && cur !== documentElement) {
        if ((cur.style.position || cur.computedPosition) !== "static") {
          return cur;
        }
        cur = cur.parentElement;
      }
      return null;
    }

    appendChild(child: FakeElement) {
      if (child.parentElement) {
        child.parentElement.children = child.parentElement.children.filter((c) => c !== child);
      }
      child.parentElement = this;
      this.children.push(child);
      return child;
    }

    remove() {
      if (!this.parentElement) return;
      this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
      this.parentElement = null;
    }

    setAttribute(name: string, val: string) {
      this.attrs.set(name, val);
    }

    getAttribute(name: string) {
      return this.attrs.get(name) ?? null;
    }

    getBoundingClientRect(): Rect {
      return this.rect;
    }

    addEventListener(type: string, cb: (ev: unknown) => void) {
      const list = this.listeners.get(type) ?? [];
      list.push(cb);
      this.listeners.set(type, list);
    }

    attachShadow() {
      this.shadowRoot = new FakeElement("shadow-root");
      return this.shadowRoot;
    }

    matchesSimple(sel: string): boolean {
      const s = sel.trim();
      if (s === "aside.app-shell-left-panel") {
        return this.tagName === "ASIDE" && this.className.split(/\s+/).includes("app-shell-left-panel");
      }
      if (s === 'nav[class*="group/sidebar-rail"]') {
        return this.tagName === "NAV" && this.className.includes("group/sidebar-rail");
      }
      if (s === 'nav[class*="group/sidebar-rail"] [class*="group/nav-list"]' || s === '[class*="group/nav-list"]') {
        return this.className.includes("group/nav-list");
      }
      if (s === "a") return this.tagName === "A";
      if (s === "button") return this.tagName === "BUTTON";
      if (s === '[role="separator"]') return this.attrs.get("role") === "separator";
      if (s === '[role="button"]') return this.attrs.get("role") === "button";
      if (s === '[role="link"]') return this.attrs.get("role") === "link";
      if (s === '[role="tab"]') return this.attrs.get("role") === "tab";
      if (s === '[role="menuitem"]') return this.attrs.get("role") === "menuitem";
      if (s === '[role="treeitem"]') return this.attrs.get("role") === "treeitem";
      if (s === '[role="option"]') return this.attrs.get("role") === "option";
      if (s === "[data-panel-resize-handle-id]") return this.attrs.has("data-panel-resize-handle-id");
      if (s === "[data-resize-handle]") return this.attrs.has("data-resize-handle");
      return false;
    }

    closest(selectorList: string): FakeElement | null {
      const parts = selectorList.split(",").map((p) => p.trim());
      let cur: FakeElement | null = this;
      while (cur) {
        if (parts.some((p) => cur!.matchesSimple(p))) return cur;
        cur = cur.parentElement;
      }
      return null;
    }

    querySelector(sel: string): FakeElement | null {
      return this.querySelectorAll(sel)[0] ?? null;
    }

    querySelectorAll(sel: string): FakeElement[] {
      const out: FakeElement[] = [];
      const walk = (node: FakeElement) => {
        for (const child of node.children) {
          if (child.matchesSimple(sel)) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    }
  }

  const documentElement = new FakeElement("html");
  documentElement.setAttribute("data-theme", "dark");
  const body = new FakeElement("body");
  documentElement.appendChild(body);

  const shellParent = new FakeElement("div");
  shellParent.computedPosition = opts.parentPosition;
  shellParent.rect = opts.parentRect;
  body.appendChild(shellParent);

  const aside = new FakeElement("aside");
  aside.className = "app-shell-left-panel";
  aside.computedDisplay = "flex";
  aside.computedFlexDirection = "row";
  aside.rect = opts.asideRect;
  shellParent.appendChild(aside);

  const navRail = new FakeElement("nav");
  navRail.className = "group/sidebar-rail";
  navRail.rect = makeRect(0, opts.asideRect.top, 52, opts.asideRect.height);
  aside.appendChild(navRail);

  const navList = new FakeElement("div");
  navList.className = "group/nav-list";
  navList.rect = makeRect(8, opts.asideRect.top + 8, 36, 260);
  navRail.appendChild(navList);

  const threadBtn = new FakeElement("button");
  threadBtn.textContent = "Chat Thread";
  aside.appendChild(threadBtn);

  const resizeHandle = new FakeElement("div");
  resizeHandle.setAttribute("role", "separator");
  aside.appendChild(resizeHandle);

  const docListeners = new Map<string, Array<(ev: unknown) => void>>();
  const winListeners = new Map<string, Array<(ev: unknown) => void>>();
  const resizeCallbacks: Array<() => void> = [];

  class FakeResizeObserver {
    cb: () => void;
    constructor(cb: () => void) {
      this.cb = cb;
      resizeCallbacks.push(cb);
    }
    observe() {}
    disconnect() {}
  }

  class FakeMutationObserver {
    observe() {}
    disconnect() {}
  }

  const findById = (root: FakeElement, id: string): FakeElement | null => {
    if (root.id === id) return root;
    for (const c of root.children) {
      const hit = findById(c, id);
      if (hit) return hit;
    }
    return null;
  };

  const documentObj = {
    readyState: "complete",
    documentElement,
    body,
    contains: (node: FakeNode) => documentElement.contains(node),
    createElement: (tag: string) => new FakeElement(tag),
    createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
    getElementById: (id: string) => findById(documentElement, id),
    querySelector: (sel: string) => documentElement.querySelector(sel),
    querySelectorAll: (sel: string) => documentElement.querySelectorAll(sel),
    addEventListener: (type: string, cb: (ev: unknown) => void) => {
      const list = docListeners.get(type) ?? [];
      list.push(cb);
      docListeners.set(type, list);
    },
    removeEventListener: () => {},
  };

  const windowObj: Record<string, unknown> = {
    innerWidth: 1440,
    innerHeight: 900,
    document: documentObj,
    Node: FakeNode,
    Element: FakeElement,
    HTMLElement: FakeElement,
    ResizeObserver: FakeResizeObserver,
    MutationObserver: FakeMutationObserver,
    getComputedStyle: (el: FakeElement) => ({
      position: el.style.position || el.computedPosition,
      display: el.style.display || el.computedDisplay,
      flexDirection: el.style.flexDirection || el.computedFlexDirection,
      colorScheme: "dark",
      backgroundColor: "rgba(0, 0, 0, 0)",
      getPropertyValue: () => "",
    }),
    matchMedia: () => ({ matches: false }),
    addEventListener: (type: string, cb: (ev: unknown) => void) => {
      const list = winListeners.get(type) ?? [];
      list.push(cb);
      winListeners.set(type, list);
    },
    removeEventListener: () => {},
    __codexRepoWikiMountShadow: () => ({
      setTheme: () => {},
      setActiveProject: () => {},
      deliver: () => {},
      unmount: () => {},
    }),
  };

  const context = vm.createContext({
    window: windowObj,
    document: documentObj,
    Node: FakeNode,
    Element: FakeElement,
    HTMLElement: FakeElement,
    ResizeObserver: FakeResizeObserver,
    MutationObserver: FakeMutationObserver,
    setTimeout,
    clearTimeout,
  });

  const script = buildShellScript({
    mode: "shadow-binding",
    daemonOrigin: "http://127.0.0.1:17777",
    daemonToken: "test-token",
  });
  vm.runInContext(script, context);

  return {
    windowObj,
    documentObj,
    shellParent,
    aside,
    threadBtn,
    resizeHandle,
    triggerResize: () => resizeCallbacks.forEach((cb) => cb()),
    dispatchDocumentClick: (target: FakeElement) => {
      for (const cb of docListeners.get("click") ?? []) {
        cb({ target });
      }
    },
  };
}

describe("injector shell right-pane docking", () => {
  it("subtracts positioned containing block top offset so docked pane never double-offsets", () => {
    const env = createFakeDom({
      parentPosition: "relative",
      parentRect: makeRect(0, 46, 1440, 854),
      asideRect: makeRect(0, 46, 405, 854),
    });

    (env.windowObj.__codexRepoWikiToggle as () => void)();
    const overlay = env.documentObj.getElementById("codex-repowiki-overlay");
    expect(overlay).not.toBeNull();
    expect(overlay!.parentElement).toBe(env.shellParent);
    expect(overlay!.style.position).toBe("absolute");
    expect(overlay!.style.left).toBe("405px");
    expect(overlay!.style.top).toBe("0px");
  });

  it("uses viewport top offset when shell parent is static", () => {
    const env = createFakeDom({
      parentPosition: "static",
      parentRect: makeRect(0, 0, 1440, 900),
      asideRect: makeRect(0, 46, 405, 854),
    });

    (env.windowObj.__codexRepoWikiToggle as () => void)();
    const overlay = env.documentObj.getElementById("codex-repowiki-overlay");
    expect(overlay).not.toBeNull();
    expect(overlay!.parentElement).toBe(env.shellParent);
    expect(overlay!.style.left).toBe("405px");
    expect(overlay!.style.top).toBe("46px");
  });

  it("falls back to fixed on body if aside parent does not span the app shell width", () => {
    const env = createFakeDom({
      parentPosition: "relative",
      parentRect: makeRect(0, 46, 405, 854),
      asideRect: makeRect(0, 46, 405, 854),
    });

    (env.windowObj.__codexRepoWikiToggle as () => void)();
    const overlay = env.documentObj.getElementById("codex-repowiki-overlay");
    expect(overlay).not.toBeNull();
    expect(overlay!.parentElement).toBe(env.documentObj.body);
    expect(overlay!.style.position).toBe("fixed");
    expect(overlay!.style.left).toBe("405px");
    expect(overlay!.style.top).toBe("46px");
  });

  it("updates right-pane left bound live when sidebar collapses and ignores separator clicks", () => {
    const env = createFakeDom({
      parentPosition: "relative",
      parentRect: makeRect(0, 46, 1440, 854),
      asideRect: makeRect(0, 46, 405, 854),
    });

    (env.windowObj.__codexRepoWikiToggle as () => void)();
    const overlay = env.documentObj.getElementById("codex-repowiki-overlay")!;
    expect(overlay.style.display).toBe("block");
    expect(overlay.style.left).toBe("405px");

    // Dragging/clicking sidebar resize separator must NOT dismiss RepoWiki.
    env.dispatchDocumentClick(env.resizeHandle);
    expect(overlay.style.display).toBe("block");

    // Collapsing sidebar to rail width updates left edge dynamically.
    env.aside.rect = makeRect(0, 46, 52, 854);
    env.triggerResize();
    expect(overlay.style.left).toBe("52px");

    // Clicking an actual sidebar thread button dismisses RepoWiki.
    env.dispatchDocumentClick(env.threadBtn);
    expect(overlay.style.display).toBe("none");
  });
});
