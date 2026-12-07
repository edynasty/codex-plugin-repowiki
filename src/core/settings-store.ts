import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import {
  repowikiSettingsSchema,
  type RepoWikiSettingsValues,
} from "../shared/settings";

export interface SettingsReadState {
  status: "ready";
  values: RepoWikiSettingsValues;
}

export type SettingsListener = (state: SettingsReadState) => void | Promise<void>;

export function getConfigDir(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir(),
): string {
  const override = env.CODEX_REPOWIKI_CONFIG_DIR?.trim();
  if (override) {
    return path.resolve(override);
  }
  if (platform === "win32") {
    const appData = env.APPDATA?.trim() || path.win32.join(homeDir, "AppData", "Roaming");
    return path.win32.join(appData, "codex-repowiki");
  }
  return path.join(homeDir, ".config", "codex-repowiki");
}

export function getDefaultSettingsFilePath(): string {
  return path.join(getConfigDir(), "settings.json");
}

export class LocalSettingsStore {
  private readonly filePath: string;
  private cached: RepoWikiSettingsValues | null = null;
  private readonly listeners = new Set<SettingsListener>();

  constructor(filePath: string = getDefaultSettingsFilePath()) {
    this.filePath = filePath;
  }

  getFilePath(): string {
    return this.filePath;
  }

  async read(): Promise<SettingsReadState> {
    if (this.cached) {
      return { status: "ready", values: { ...this.cached } };
    }
    try {
      const raw = await fs.readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as unknown;
      const normalized =
        parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : {};
      if (normalized.executorMode === "paseo") {
        normalized.executorMode = "codex";
      }
      this.cached = repowikiSettingsSchema.parse(normalized);
    } catch {
      this.cached = repowikiSettingsSchema.parse({});
    }
    return { status: "ready", values: { ...this.cached } };
  }

  async update(
    patch: Partial<RepoWikiSettingsValues>,
  ): Promise<SettingsReadState> {
    const current = (await this.read()).values;
    const merged = repowikiSettingsSchema.parse({ ...current, ...patch });
    await this.writeAtomically(merged);
    this.cached = merged;
    const state: SettingsReadState = { status: "ready", values: { ...merged } };
    for (const listener of this.listeners) {
      await listener(state);
    }
    return state;
  }

  subscribe(listener: SettingsListener): () => void {
    this.listeners.add(listener);
    void this.read().then((state) => listener(state));
    return () => {
      this.listeners.delete(listener);
    };
  }

  private async writeAtomically(values: RepoWikiSettingsValues): Promise<void> {
    const dir = path.dirname(this.filePath);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const tmpPath = `${this.filePath}.tmp-${process.pid}-${Date.now()}`;
    const payload = `${JSON.stringify(values, null, 2)}\n`;
    await fs.writeFile(tmpPath, payload, { encoding: "utf8", mode: 0o600 });
    await fs.rename(tmpPath, this.filePath);
    if (process.platform !== "win32") {
      await fs.chmod(this.filePath, 0o600);
    }
  }
}
