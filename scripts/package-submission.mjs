import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import * as zlib from "node:zlib";

export const AGENT_PLUGINS_MANIFEST_SCHEMA =
  "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json";
export const AGENT_PLUGINS_MCP_SCHEMA =
  "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json";

const MAX_ASSET_BYTES = 5 * 1024 * 1024;
const FORBIDDEN_ENTRY_RE =
  /(^|\/)(\.env(\..+)?|\.DS_Store|auth\.json|\.app\.json|node_modules|.*\.pem|.*\.key|.*\.p12)$/i;

// Excluded from canonical Agent Plugins 1.0 public submission ZIPs:
// OpenAI's ingestion derives .codex-plugin/plugin.json and .mcp.json from root plugin.json + mcp.json,
// and unreferenced preview screenshots must not be packaged.
const SUBMISSION_EXCLUDED_REL_PATHS = new Set([
  ".codex-plugin/plugin.json",
  ".mcp.json",
  ".app.json",
  "assets/screenshot-wiki.png",
]);

const SUPPORTED_CATEGORIES = new Set([
  "Business & Operations",
  "Communication",
  "Creativity",
  "Data & Analytics",
  "Developer Tools",
  "Education & Research",
  "Entertainment",
  "Finance",
  "Healthcare",
  "Other",
  "Productivity",
  "Scientific Research",
  "Security",
  "Travel",
]);

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;
const PACKAGE_NAME_RE = /^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
const MENTION_RE = /(?:^|\s)@[A-Za-z0-9_.-]+/;

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Pure Node.js standard ZIP archive builder (DEFLATE, UTF-8 filenames, POSIX 0644 perms).
 * Works identically on Linux, macOS, and Windows with zero external CLI dependencies.
 */
export function buildZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  // Deterministic DOS timestamp: 2026-01-01 00:00:00
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;

  for (const entry of entries) {
    const name = entry.name.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!name || name.includes("..") || FORBIDDEN_ENTRY_RE.test(name)) {
      throw new Error(`Refusing unsafe or forbidden zip entry: ${name}`);
    }
    const nameBuf = Buffer.from(name, "utf8");
    const rawBuf = Buffer.isBuffer(entry.data)
      ? entry.data
      : Buffer.from(entry.data, "utf8");
    const checksum = crc32(rawBuf);
    const compressed = zlib.deflateRawSync(rawBuf, { level: 9 });
    const useDeflate = compressed.length < rawBuf.length;
    const payload = useDeflate ? compressed : rawBuf;
    const method = useDeflate ? 8 : 0;

    // Local file header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed: 2.0
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, nameBuf, payload);

    // Central directory header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE((3 << 8) | 20, 4); // version made by: Unix, 2.0
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42); // relative offset of local header

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

function assertHttpsUrl(label, value, errors, maxLen = 1024) {
  if (typeof value !== "string" || !value.trim()) {
    errors.push(`Missing required HTTPS URL: ${label}`);
    return;
  }
  if (value.length > maxLen) {
    errors.push(`${label} exceeds ${maxLen} characters (${value.length})`);
  }
  try {
    const u = new URL(value);
    if (u.protocol !== "https:") {
      errors.push(`${label} must use https:// (got ${value})`);
    }
    if (u.username || u.password) {
      errors.push(`${label} must not contain embedded credentials`);
    }
  } catch {
    errors.push(`${label} is not a valid URL: ${value}`);
  }
}

function assertSingleLineLimit(label, value, maxLen, errors) {
  if (typeof value !== "string" || !value.trim()) {
    errors.push(`Missing required ${label}`);
    return;
  }
  if (/[\r\n]/.test(value)) {
    errors.push(`${label} must fit on a single line`);
  }
  if (value.length > maxLen) {
    errors.push(`${label} must be at most ${maxLen} characters (got ${value.length})`);
  }
}

async function validateSvgDimensions(absPath, ref, errors) {
  const svg = await fs.readFile(absPath, "utf8");
  const openTagMatch = svg.match(/<svg\b([^>]*)>/i);
  if (!openTagMatch) {
    errors.push(`SVG root element must be <svg>: ${ref}`);
    return;
  }
  const attrs = openTagMatch[1];
  const widthMatch = attrs.match(/\bwidth\s*=\s*"([^"]+)"/i);
  const heightMatch = attrs.match(/\bheight\s*=\s*"([^"]+)"/i);
  const viewBoxMatch = attrs.match(/\bviewBox\s*=\s*"([^"]+)"/i);

  let width;
  let height;
  if (widthMatch && heightMatch) {
    if (!/^\d+(?:\.\d+)?$/.test(widthMatch[1]) || !/^\d+(?:\.\d+)?$/.test(heightMatch[1])) {
      errors.push(`SVG width/height must be numeric without units: ${ref}`);
      return;
    }
    width = Number(widthMatch[1]);
    height = Number(heightMatch[1]);
  } else if (viewBoxMatch) {
    const parts = viewBoxMatch[1].trim().split(/[\s,]+/).map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
      errors.push(`SVG viewBox must contain 4 numeric values: ${ref}`);
      return;
    }
    width = parts[2];
    height = parts[3];
  } else {
    errors.push(`SVG must define numeric width/height or viewBox: ${ref}`);
    return;
  }

  if (!(width > 0 && height > 0)) {
    errors.push(`SVG dimensions must be positive: ${ref}`);
  } else if (width !== height) {
    errors.push(`SVG icon must be square (${width}x${height}): ${ref}`);
  } else if (width < 48 || height < 48) {
    errors.push(`SVG icon must be at least 48x48 (${width}x${height}): ${ref}`);
  }
}

async function collectFilesRecursive(baseDir, prefix = "") {
  const out = [];
  const dirEntries = await fs.readdir(baseDir, { withFileTypes: true });
  dirEntries.sort((a, b) => a.name.localeCompare(b.name));
  for (const dirent of dirEntries) {
    const abs = path.join(baseDir, dirent.name);
    const rel = prefix ? `${prefix}/${dirent.name}` : dirent.name;
    if (FORBIDDEN_ENTRY_RE.test(rel)) continue;
    if (dirent.isDirectory()) {
      out.push(...(await collectFilesRecursive(abs, rel)));
    } else if (dirent.isFile()) {
      out.push({ abs, rel });
    }
  }
  return out;
}

export async function validateSubmissionPlugin(pluginRoot, manifest) {
  const errors = [];

  for (const field of ["name", "version", "description", "license"]) {
    if (typeof manifest?.[field] !== "string" || !manifest[field].trim()) {
      errors.push(`Missing required manifest.${field}`);
    }
  }
  if (typeof manifest?.name === "string" && (manifest.name.length > 64 || !PACKAGE_NAME_RE.test(manifest.name))) {
    errors.push(`Invalid manifest.name: ${manifest.name}`);
  }
  if (manifest?.requires_local_executor !== true) {
    errors.push("manifest.requires_local_executor must be true for Desktop-only local stdio MCP plugins");
  }
  if (manifest?.apps !== undefined && manifest?.apps !== null) {
    errors.push("Public submissions must not declare manifest.apps");
  }
  const openaiExt = manifest?.extensions?.["com.openai"];
  if (openaiExt?.apps !== undefined && openaiExt?.apps !== null) {
    errors.push("Public submissions must not declare extensions.com.openai.apps");
  }

  const ui = manifest?.interface ?? openaiExt?.interface ?? {};
  assertSingleLineLimit("manifest.interface.displayName", ui.displayName, 30, errors);
  assertSingleLineLimit("manifest.interface.shortDescription", ui.shortDescription, 30, errors);
  assertSingleLineLimit("manifest.interface.developerName", ui.developerName, 80, errors);
  if (typeof ui.longDescription !== "string" || !ui.longDescription.trim()) {
    errors.push("Missing required manifest.interface.longDescription");
  } else if (ui.longDescription.length > 4000) {
    errors.push(`manifest.interface.longDescription must be at most 4000 characters (${ui.longDescription.length})`);
  }

  if (typeof ui.category !== "string" || !SUPPORTED_CATEGORIES.has(ui.category)) {
    errors.push(`manifest.interface.category must be a supported OpenAI category (got ${String(ui.category)})`);
  }

  for (const field of ["logo", "logoDark", "composerIcon"]) {
    if (typeof ui[field] !== "string" || !ui[field].trim()) {
      errors.push(`Missing required manifest.interface.${field}`);
    }
  }

  // OpenAI Plugin Dashboard rejects `interface.screenshots` in plugin.json
  if (Object.prototype.hasOwnProperty.call(ui, "screenshots")) {
    errors.push("Remove `interface.screenshots` from the plugin manifest.");
  }

  if (ui.brandColor !== undefined && !HEX_COLOR_RE.test(String(ui.brandColor))) {
    errors.push(`manifest.interface.brandColor must be a 6-digit hex color (got ${String(ui.brandColor)})`);
  }
  if (ui.brandColorDark !== undefined && !HEX_COLOR_RE.test(String(ui.brandColorDark))) {
    errors.push(`manifest.interface.brandColorDark must be a 6-digit hex color (got ${String(ui.brandColorDark)})`);
  }

  if (ui.defaultPrompt !== undefined) {
    const prompts = Array.isArray(ui.defaultPrompt) ? ui.defaultPrompt : [ui.defaultPrompt];
    if (prompts.length > 3) {
      errors.push(`manifest.interface.defaultPrompt must have at most 3 entries (got ${prompts.length})`);
    }
    const seen = new Set();
    for (const [idx, prompt] of prompts.entries()) {
      if (typeof prompt !== "string" || !prompt.trim()) {
        errors.push(`manifest.interface.defaultPrompt[${idx}] must be a non-empty string`);
        continue;
      }
      if (/[\r\n]/.test(prompt)) {
        errors.push(`manifest.interface.defaultPrompt[${idx}] must fit on a single line`);
      }
      if (prompt.length > 128) {
        errors.push(`manifest.interface.defaultPrompt[${idx}] must be at most 128 characters (${prompt.length})`);
      }
      if (MENTION_RE.test(prompt)) {
        errors.push(`manifest.interface.defaultPrompt[${idx}] must not contain @mentions`);
      }
      const norm = prompt.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
      if (seen.has(norm)) {
        errors.push(`manifest.interface.defaultPrompt[${idx}] duplicates another starter prompt`);
      }
      seen.add(norm);
    }
  }

  assertHttpsUrl("manifest.homepage", manifest?.homepage, errors, 2048);
  assertHttpsUrl("manifest.interface.websiteURL", ui.websiteURL, errors, 1024);
  assertHttpsUrl("manifest.interface.supportURL", ui.supportURL, errors, 1024);
  assertHttpsUrl("manifest.interface.privacyPolicyURL", ui.privacyPolicyURL, errors, 1024);
  assertHttpsUrl("manifest.interface.termsOfServiceURL", ui.termsOfServiceURL, errors, 1024);

  const assetRefs = [
    ui.logo,
    ui.logoDark,
    ui.composerIcon,
    ui.composerIconDark,
  ].filter((v) => typeof v === "string" && v.trim());

  for (const ref of assetRefs) {
    if (!ref.startsWith("./")) {
      errors.push(`Branding asset path must start with './': ${ref}`);
    }
    const abs = path.resolve(pluginRoot, ref);
    const rel = path.relative(pluginRoot, abs);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
      errors.push(`Asset escapes plugin root: ${ref}`);
      continue;
    }
    try {
      const st = await fs.stat(abs);
      if (!st.isFile()) {
        errors.push(`Asset is not a file: ${ref}`);
      } else if (st.size > MAX_ASSET_BYTES) {
        errors.push(`Asset exceeds 5 MiB limit (${st.size} bytes): ${ref}`);
      } else if (ref.toLowerCase().endsWith(".svg")) {
        await validateSvgDimensions(abs, ref, errors);
      }
    } catch {
      errors.push(`Referenced asset not found: ${ref}`);
    }
  }

  for (const requiredRel of ["dist/server.js", "dist/app.html", ".mcp.json", "skills/repowiki/SKILL.md"]) {
    try {
      const st = await fs.stat(path.join(pluginRoot, requiredRel));
      if (!st.isFile() || st.size === 0) {
        errors.push(`Required plugin artifact is empty or not a file: ${requiredRel}`);
      }
    } catch {
      errors.push(`Missing required plugin artifact: ${requiredRel}`);
    }
  }

  return errors;
}

/**
 * Produces a strict Agent Plugins 1.0 root `plugin.json` conforming to
 * https://agent-plugins.org/schemas/1.0.0/plugin.schema.json (additionalProperties: false).
 */
export function buildPortableAgentPluginManifest(codexManifest) {
  const portable = {
    $schema: AGENT_PLUGINS_MANIFEST_SCHEMA,
    name: codexManifest.name,
  };

  for (const key of ["version", "description", "homepage", "repository", "license"]) {
    if (typeof codexManifest[key] === "string" && codexManifest[key].trim()) {
      portable[key] = codexManifest[key];
    }
  }

  if (codexManifest.author && typeof codexManifest.author === "object") {
    const author = {};
    for (const key of ["name", "email", "url"]) {
      if (typeof codexManifest.author[key] === "string" && codexManifest.author[key].trim()) {
        author[key] = codexManifest.author[key];
      }
    }
    if (Object.keys(author).length > 0) {
      portable.author = author;
    }
  }

  if (Array.isArray(codexManifest.keywords) && codexManifest.keywords.length > 0) {
    portable.keywords = codexManifest.keywords.filter((k) => typeof k === "string" && k.trim());
  }

  const rawInterface =
    codexManifest.interface ?? codexManifest.extensions?.["com.openai"]?.interface ?? {};
  const cleanInterface = { ...rawInterface };
  delete cleanInterface.screenshots;

  const existingOpenAI =
    codexManifest.extensions?.["com.openai"] &&
    typeof codexManifest.extensions["com.openai"] === "object"
      ? { ...codexManifest.extensions["com.openai"] }
      : {};
  delete existingOpenAI.apps;

  const openaiExt = {
    ...existingOpenAI,
    requires_local_executor: Boolean(
      codexManifest.requires_local_executor ?? existingOpenAI.requires_local_executor,
    ),
    interface: cleanInterface,
  };

  if (!openaiExt.publication) {
    openaiExt.publication = {
      release_notes:
        "Native Codex Desktop RepoWiki browser, automatic rwiki CLI detection and SHA-256 verified upgrades, theme-adaptive light/dark icons, Wiki Assistant diffs, stats telemetry, and GitHub Pages / Git sync.",
    };
  }

  portable.extensions = {
    ...(codexManifest.extensions && typeof codexManifest.extensions === "object"
      ? codexManifest.extensions
      : {}),
    "com.openai": openaiExt,
  };

  return portable;
}

/**
 * Produces a strict Agent Plugins 1.0 root `mcp.json` conforming to
 * https://agent-plugins.org/schemas/1.0.0/mcp.schema.json (additionalProperties: false).
 */
export function buildPortableMcpConfig(codexMcpConfig) {
  const servers = {};
  for (const [name, cfg] of Object.entries(codexMcpConfig?.mcpServers ?? {})) {
    const args = Array.isArray(cfg.args)
      ? cfg.args.map((arg) =>
          typeof arg === "string" && arg.startsWith("./")
            ? `\${PLUGIN_ROOT}/${arg.slice(2)}`
            : arg,
        )
      : [];
    const entry = {
      type: "stdio",
      command: cfg.command,
      args,
      cwd: "${PLUGIN_ROOT}",
    };
    if (cfg.env && typeof cfg.env === "object" && !Array.isArray(cfg.env)) {
      entry.env = cfg.env;
    }
    servers[name] = entry;
  }
  return {
    $schema: AGENT_PLUGINS_MCP_SCHEMA,
    mcpServers: servers,
  };
}

export async function packageCodexSubmission(rootDir, opts = {}) {
  const pluginRoot = path.join(rootDir, "plugin");
  const codexManifestPath = path.join(pluginRoot, ".codex-plugin", "plugin.json");
  const codexMcpPath = path.join(pluginRoot, ".mcp.json");

  const [codexManifestRaw, codexMcpRaw] = await Promise.all([
    fs.readFile(codexManifestPath, "utf8"),
    fs.readFile(codexMcpPath, "utf8"),
  ]);
  const codexManifest = JSON.parse(codexManifestRaw);
  const codexMcp = JSON.parse(codexMcpRaw);

  const errors = await validateSubmissionPlugin(pluginRoot, codexManifest);
  if (errors.length > 0) {
    throw new Error(`Submission validation failed:\n- ${errors.join("\n- ")}`);
  }

  const pluginFiles = await collectFilesRecursive(pluginRoot);
  const entryMap = new Map();
  for (const file of pluginFiles) {
    if (SUBMISSION_EXCLUDED_REL_PATHS.has(file.rel)) continue;
    entryMap.set(file.rel, await fs.readFile(file.abs));
  }

  // Canonical Agent Plugins 1.0 root plugin.json + mcp.json
  const portableManifest = buildPortableAgentPluginManifest(codexManifest);
  const portableMcp = buildPortableMcpConfig(codexMcp);
  entryMap.set("plugin.json", Buffer.from(`${JSON.stringify(portableManifest, null, 2)}\n`, "utf8"));
  entryMap.set("mcp.json", Buffer.from(`${JSON.stringify(portableMcp, null, 2)}\n`, "utf8"));

  // Bundle legal/license docs inside the submission archive
  for (const docFile of ["PRIVACY.md", "TERMS.md", "LICENSE"]) {
    const docPath = path.join(rootDir, docFile);
    try {
      entryMap.set(docFile, await fs.readFile(docPath));
    } catch {
      throw new Error(`Missing required root compliance document: ${docFile}`);
    }
  }

  const entries = Array.from(entryMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, data]) => ({ name, data }));

  const zipBuffer = buildZipBuffer(entries);
  const outDir = opts.outDir ?? path.join(rootDir, "dist");
  const outPath =
    opts.outPath ??
    path.join(outDir, `codex-plugin-repowiki-submission-v${codexManifest.version}.zip`);
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, zipBuffer);

  const sha256 = crypto.createHash("sha256").update(zipBuffer).digest("hex");
  return {
    outPath,
    version: codexManifest.version,
    bytes: zipBuffer.length,
    entryNames: entries.map((e) => e.name),
    sha256,
  };
}

const isCli =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  packageCodexSubmission(rootDir)
    .then((res) => {
      console.log(
        `[package:codex] ${path.relative(rootDir, res.outPath)} (${(res.bytes / 1024).toFixed(1)} kB, ${res.entryNames.length} files, sha256=${res.sha256.slice(0, 16)}...)`,
      );
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
