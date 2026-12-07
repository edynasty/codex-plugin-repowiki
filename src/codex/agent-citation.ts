import * as fs from "node:fs/promises";
import * as path from "node:path";
import { getCodexHome } from "./project-discovery";

const BEGIN_MARKER = "<!-- repowiki:begin -->";
const END_MARKER = "<!-- repowiki:end -->";

const CITATION_BLOCK = [
  BEGIN_MARKER,
  "When working in a repository that contains `.rwiki/knowledge`, use `rwiki overview`, `rwiki search`, `rwiki read`, and `rwiki sources` for fast architectural context while treating source files as final authority.",
  END_MARKER,
].join("\n");

const BLOCK_REGEX = /\n?<!-- repowiki:begin -->[\s\S]*?<!-- repowiki:end -->\n?/g;

export interface AgentCitationSyncResult {
  changed: boolean;
  filePath: string;
  backupPath?: string;
}

export async function readAgentCitationStatus(opts: {
  codexHome?: string;
} = {}): Promise<{ enabled: boolean; filePath: string }> {
  const codexHome = getCodexHome(opts.codexHome);
  const filePath = path.join(codexHome, "AGENTS.md");
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return {
      enabled: raw.includes(BEGIN_MARKER) && raw.includes(END_MARKER),
      filePath,
    };
  } catch {
    return { enabled: false, filePath };
  }
}

export async function syncAgentCitationBlock(
  enabled: boolean,
  opts: { codexHome?: string } = {},
): Promise<AgentCitationSyncResult> {
  const codexHome = getCodexHome(opts.codexHome);
  const filePath = path.join(codexHome, "AGENTS.md");
  const backupPath = path.join(codexHome, "AGENTS.md.repowiki.bak");

  let existing = "";
  let fileExisted = false;
  try {
    existing = await fs.readFile(filePath, "utf8");
    fileExisted = true;
  } catch {
    existing = "";
    fileExisted = false;
  }

  const hasBlock = existing.includes(BEGIN_MARKER) && existing.includes(END_MARKER);
  if (enabled && hasBlock) {
    return { changed: false, filePath };
  }
  if (!enabled && !hasBlock) {
    return { changed: false, filePath };
  }

  await fs.mkdir(codexHome, { recursive: true });
  let createdBackup: string | undefined;
  if (fileExisted) {
    try {
      await fs.access(backupPath);
    } catch {
      await fs.copyFile(filePath, backupPath);
      createdBackup = backupPath;
    }
  }

  let nextContent: string;
  if (enabled) {
    const trimmed = existing.trimEnd();
    nextContent = trimmed ? `${trimmed}\n\n${CITATION_BLOCK}\n` : `${CITATION_BLOCK}\n`;
  } else {
    nextContent = existing.replace(BLOCK_REGEX, "\n").replace(/\n{3,}/g, "\n\n").trimEnd();
    nextContent = nextContent ? `${nextContent}\n` : "";
  }

  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  await fs.writeFile(tmpPath, nextContent, "utf8");
  await fs.rename(tmpPath, filePath);

  return {
    changed: true,
    filePath,
    backupPath: createdBackup,
  };
}
