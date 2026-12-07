import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { execCommand } from "../core/process";
import type { DiscoveredProject } from "../shared/protocol";

export interface DiscoverCodexProjectsOptions {
  codexHome?: string;
  filterExisting?: boolean;
}

export function getCodexHome(
  override?: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const explicit = override?.trim() || env.CODEX_HOME?.trim();
  return explicit ? path.resolve(explicit) : path.join(os.homedir(), ".codex");
}

function stableProjectId(rootPath: string): string {
  return `codex-${crypto.createHash("sha256").update(rootPath).digest("hex").slice(0, 12)}`;
}

async function isDirectory(dirPath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(dirPath);
    return stat.isDirectory();
  } catch {
    return false;
  }
}

async function findHighestStateSqlite(codexHome: string): Promise<string | null> {
  try {
    const entries = await fs.readdir(codexHome);
    let bestVersion = -1;
    let bestFile: string | null = null;
    for (const entry of entries) {
      const m = /^state_(\d+)\.sqlite$/.exec(entry);
      if (!m) continue;
      const version = Number(m[1]);
      if (Number.isFinite(version) && version > bestVersion) {
        bestVersion = version;
        bestFile = path.join(codexHome, entry);
      }
    }
    return bestFile;
  } catch {
    return null;
  }
}

interface SqliteProjectRow {
  id?: string;
  name?: string;
  rootPath?: string;
}

async function querySqliteProjects(dbPath: string): Promise<SqliteProjectRow[]> {
  const sql = `
    SELECT p.id AS id, p.name AS name, r.path AS rootPath
    FROM projects p
    INNER JOIN project_roots r ON r.project_id = p.id
    ORDER BY p.position ASC, r.position ASC
  `;

  try {
    const mod = (await import("node:sqlite")) as {
      DatabaseSync?: new (
        filename: string,
        opts?: { readOnly?: boolean; open?: boolean },
      ) => {
        prepare: (query: string) => { all: () => SqliteProjectRow[] };
        close: () => void;
      };
    };
    if (mod?.DatabaseSync) {
      const db = new mod.DatabaseSync(dbPath, { readOnly: true });
      try {
        return db.prepare(sql).all();
      } finally {
        db.close();
      }
    }
  } catch {
    // Fall through to sqlite3 CLI fallback for Node 20 or locked/corrupt DB
  }

  try {
    const { stdout } = await execCommand("sqlite3", ["-readonly", "-json", dbPath, sql], {
      timeout: 3_000,
    });
    const parsed = JSON.parse(stdout.trim() || "[]");
    return Array.isArray(parsed) ? (parsed as SqliteProjectRow[]) : [];
  } catch {
    return [];
  }
}

async function parseConfigTomlProjects(codexHome: string): Promise<string[]> {
  try {
    const raw = await fs.readFile(path.join(codexHome, "config.toml"), "utf8");
    const roots: string[] = [];
    const regex = /^\s*\[projects\."([^"]+)"\]\s*$/gm;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(raw)) !== null) {
      const candidate = match[1]?.replace(/\\"/g, '"').replace(/\\\\/g, "\\").trim();
      if (candidate) roots.push(candidate);
    }
    return roots;
  } catch {
    return [];
  }
}

export async function discoverCodexProjects(
  opts: DiscoverCodexProjectsOptions = {},
): Promise<DiscoveredProject[]> {
  const codexHome = getCodexHome(opts.codexHome);
  const filterExisting = opts.filterExisting ?? true;
  const seen = new Map<string, DiscoveredProject>();

  const stateDb = await findHighestStateSqlite(codexHome);
  if (stateDb) {
    const rows = await querySqliteProjects(stateDb);
    for (const row of rows) {
      if (!row.rootPath || typeof row.rootPath !== "string") continue;
      const normalized = path.resolve(row.rootPath);
      if (seen.has(normalized)) continue;
      if (filterExisting && !(await isDirectory(normalized))) continue;
      seen.set(normalized, {
        id: row.id?.trim() || stableProjectId(normalized),
        name: row.name?.trim() || path.basename(normalized) || normalized,
        rootPath: normalized,
        source: "codex-sqlite",
      });
    }
  }

  const configPaths = await parseConfigTomlProjects(codexHome);
  for (const rawPath of configPaths) {
    const normalized = path.resolve(rawPath);
    if (seen.has(normalized)) continue;
    if (filterExisting && !(await isDirectory(normalized))) continue;
    seen.set(normalized, {
      id: stableProjectId(normalized),
      name: path.basename(normalized) || normalized,
      rootPath: normalized,
      source: "codex-config",
    });
  }

  return Array.from(seen.values());
}
