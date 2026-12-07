import { describe, expect, it, vi } from "vitest";
import {
  CdpBindingTransport,
  HttpTransport,
  resolveActiveProjectHint,
} from "../../src/shim/transport";
import { buildTheme } from "../../src/shim/theme";
import { interpolateTemplate } from "../../src/shim/plugin-client";
import { wikiRegistryGetRpc } from "../../src/shared/rpc";

describe("shim/transport", () => {
  it("HttpTransport sends Bearer token and parses RPC JSON", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe("http://127.0.0.1:41234/api/rpc/repowiki.registry-get");
      expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer tok123");
      return new Response(
        JSON.stringify({ customProjects: [], projectSpaces: {}, exportConfigs: {} }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const transport = new HttpTransport({
      baseUrl: "http://127.0.0.1:41234",
      token: "tok123",
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    const res = await transport.callRpc(wikiRegistryGetRpc, {});
    expect(res.customProjects).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("CdpBindingTransport correlates out-of-order responses and rejects errors", async () => {
    const sent: Array<{ id: string; kind: string; name?: string }> = [];
    const transport = new CdpBindingTransport((raw) => {
      sent.push(JSON.parse(raw));
    }, 2_000);

    const p1 = transport.callRpcByName("repowiki.a", { x: 1 });
    const p2 = transport.callRpcByName("repowiki.b", { x: 2 });

    expect(sent).toHaveLength(2);
    transport.deliver(sent[1].id, { ok: true, data: { second: true } });
    transport.deliver(sent[0].id, { ok: false, error: "boom" });

    await expect(p2).resolves.toEqual({ second: true });
    await expect(p1).rejects.toThrow("boom");
  });
});

describe("shim/theme", () => {
  it("builds light and dark PluginTheme objects with Codex CSS variable overrides", () => {
    const dark = buildTheme("dark", {
      "--bg-primary": "#111215",
      "--text-primary": "#EAECEF",
      "--accent-primary": "#10A37F",
    });
    const light = buildTheme("light");

    expect(dark.mode).toBe("dark");
    expect(dark.colors.surface0).toBe("#111215");
    expect(dark.colors.foreground).toBe("#EAECEF");
    expect(dark.colors.accent).toBe("#10A37F");
    expect(dark.colors.statusSuccess).toBeTruthy();
    expect(light.mode).toBe("light");
    expect(light.colors.surface0).not.toBe(dark.colors.surface0);
  });

  it("interpolates double-brace {{var}} templates cleanly and resolves project hints safely", () => {
    expect(interpolateTemplate("Found {{version}} at {{path}}", { version: "0.2.0", path: "/bin/rwiki" })).toBe(
      "Found 0.2.0 at /bin/rwiki",
    );
    expect(interpolateTemplate("Count: {count}", { count: 3 })).toBe("Count: 3");

    const projects = [
      { id: "p1", name: "RepoWiki", displayName: "RepoWiki", rootPath: "/Users/dev/RepoWiki" },
      { id: "p2", name: "codex", displayName: "codex", rootPath: "/Users/dev/codex" },
    ];
    expect(resolveActiveProjectHint("/Users/dev/RepoWiki", projects)).toBe("/Users/dev/RepoWiki");
    expect(resolveActiveProjectHint("RepoWiki", projects)).toBe("/Users/dev/RepoWiki");
    // Unmatched thread or window title must return null (stay in Lobby, never open broken WikiView)
    expect(resolveActiveProjectHint("Help me debug webpack config", projects)).toBeNull();
  });
});
