import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import * as zlib from "node:zlib";

const MAX_ASSET_BYTES = 5 * 1024 * 1024;
const FORBIDDEN_ENTRY_RE =
  /(^|\/)(\.env(\..+)?|\.DS_Store|auth\.json|node_modules|.*\.pem|.*\.key|.*\.p12)$/i;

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

function assertHttpsUrl(label, value, errors) {
  if (typeof value !== "string" || !value.trim()) {
    errors.push(`Missing required HTTPS URL: ${label}`);
    return;
  }
  try {
    const u = new URL(value);
    if (u.protocol !== "https:") {
      errors.push(`${label} must use https:// (got ${value})`);
    }
  } catch {
    errors.push(`${label} is not a valid URL: ${value}`);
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
  if (manifest?.requires_local_executor !== true) {
    errors.push("manifest.requires_local_executor must be true for Desktop-only local stdio MCP plugins");
  }

  const ui = manifest?.interface ?? {};
  for (const field of [
    "displayName",
    "shortDescription",
    "longDescription",
    "developerName",
    "category",
    "logo",
    "logoDark",
    "composerIcon",
  ]) {
    if (typeof ui[field] !== "string" || !ui[field].trim()) {
      errors.push(`Missing required manifest.interface.${field}`);
    }
  }

  assertHttpsUrl("manifest.homepage", manifest?.homepage, errors);
  assertHttpsUrl("manifest.interface.websiteURL", ui.websiteURL, errors);
  assertHttpsUrl("manifest.interface.supportURL", ui.supportURL, errors);
  assertHttpsUrl("manifest.interface.privacyPolicyURL", ui.privacyPolicyURL, errors);
  assertHttpsUrl("manifest.interface.termsOfServiceURL", ui.termsOfServiceURL, errors);

  if (!Array.isArray(ui.screenshots) || ui.screenshots.length === 0) {
    errors.push("manifest.interface.screenshots must include at least one preview image");
  }

  const assetRefs = [
    ui.logo,
    ui.logoDark,
    ui.composerIcon,
    ui.composerIconDark,
    ...(Array.isArray(ui.screenshots) ? ui.screenshots : []),
  ].filter((v) => typeof v === "string" && v.trim());

  for (const ref of assetRefs) {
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

export function buildPortableAgentPluginManifest(codexManifest) {
  return {
    ...codexManifest,
    mcpServers: "./mcp.json",
    extensions: {
      "com.openai": {
        requires_local_executor: Boolean(codexManifest.requires_local_executor),
        interface: codexManifest.interface,
      },
    },
  };
}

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
    servers[name] = {
      type: "stdio",
      ...cfg,
      args,
      cwd: "${PLUGIN_ROOT}",
    };
  }
  return { mcpServers: servers };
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
    entryMap.set(file.rel, await fs.readFile(file.abs));
  }

  // Add portable Agent Plugins root plugin.json + mcp.json alongside .codex-plugin/ + .mcp.json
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
