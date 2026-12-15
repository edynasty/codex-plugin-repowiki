import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build as esbuild } from "esbuild";
import react from "@vitejs/plugin-react";
import { build as viteBuild } from "vite";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(rootDir, "plugin", "dist");

const sharedAliases = {
  "react-native": "react-native-web",
  "@getpaseo/plugin/client/ui": path.join(rootDir, "src/shim/plugin-client-ui.tsx"),
  "@getpaseo/plugin/client": path.join(rootDir, "src/shim/plugin-client.tsx"),
  "@getpaseo/plugin": path.join(rootDir, "src/shim/plugin-core.ts"),
};

async function buildAppHtml() {
  const result = await viteBuild({
    configFile: false,
    root: rootDir,
    plugins: [react()],
    resolve: { alias: sharedAliases },
    define: {
      "process.env.NODE_ENV": JSON.stringify("production"),
    },
    build: {
      write: false,
      target: "es2022",
      minify: true,
      cssCodeSplit: false,
      lib: {
        entry: path.join(rootDir, "src/mcp/app-entry.tsx"),
        name: "__codexRepoWikiMcpApp",
        formats: ["iife"],
        fileName: () => "app.iife.js",
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => r.output);
  const chunks = outputs.filter((item) => item.type === "chunk");
  if (chunks.length !== 1) {
    throw new Error(`Expected exactly 1 JS chunk for MCP App, got ${chunks.length}`);
  }
  const code = chunks[0].code;
  const extraCss = outputs
    .filter((item) => item.type === "asset" && String(item.fileName).endsWith(".css"))
    .map((item) => String(item.source))
    .join("\n");

  const [template, openaiStyles] = await Promise.all([
    readFile(path.join(rootDir, "src/mcp/app.html"), "utf8"),
    readFile(new URL(import.meta.resolve("@openai/mcp-extensions/app/styles.css")), "utf8"),
  ]);

  const combinedCss = [openaiStyles, extraCss].filter(Boolean).join("\n");
  const html = template
    .replace("<!-- APP_STYLES -->", () => `<style>${combinedCss}</style>`)
    .replace(
      "<!-- APP_SCRIPT -->",
      () => `<script>${code.replace(/<\/script/gi, "<\\/script")}</script>`,
    );

  await writeFile(path.join(outDir, "app.html"), html, "utf8");
  return Buffer.byteLength(html, "utf8");
}

async function buildMcpServer() {
  const outfile = path.join(outDir, "server.js");
  await esbuild({
    entryPoints: [path.join(rootDir, "src/mcp/server.ts")],
    bundle: true,
    platform: "node",
    target: "node20",
    format: "esm",
    minify: false,
    outfile,
    banner: {
      js: `import { createRequire as __rwikiCreateRequire } from "node:module"; const require = __rwikiCreateRequire(import.meta.url);`,
    },
  });
  const statBuf = await readFile(outfile);
  return statBuf.byteLength;
}

async function main() {
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  const [htmlBytes, serverBytes] = await Promise.all([
    buildAppHtml(),
    buildMcpServer(),
  ]);

  console.log(
    `[build:plugin] plugin/dist/app.html (${(htmlBytes / 1024).toFixed(1)} kB), plugin/dist/server.js (${(serverBytes / 1024).toFixed(1)} kB)`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
