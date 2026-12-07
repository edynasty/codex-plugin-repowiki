import * as path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const rootDir = path.resolve(import.meta.dirname);

const sharedAliases = {
  "react-native": "react-native-web",
  "@getpaseo/plugin/client/ui": path.resolve(rootDir, "src/shim/plugin-client-ui.tsx"),
  "@getpaseo/plugin/client": path.resolve(rootDir, "src/shim/plugin-client.tsx"),
  "@getpaseo/plugin": path.resolve(rootDir, "src/shim/plugin-core.ts"),
};

export default defineConfig(({ mode }) => {
  if (mode === "shadow") {
    return {
      plugins: [react()],
      resolve: { alias: sharedAliases },
      define: {
        "process.env.NODE_ENV": JSON.stringify("production"),
      },
      build: {
        outDir: path.resolve(rootDir, "dist/injector"),
        emptyOutDir: false,
        cssCodeSplit: false,
        lib: {
          entry: path.resolve(rootDir, "src/injector/shadow-entry.tsx"),
          name: "__codexRepoWikiShadowBundle",
          formats: ["iife"],
          fileName: () => "shadow-ui.iife.js",
        },
        rollupOptions: {
          output: {
            inlineDynamicImports: true,
          },
        },
      },
    };
  }

  return {
    root: path.resolve(rootDir, "src/web"),
    plugins: [react()],
    resolve: { alias: sharedAliases },
    define: {
      "process.env.NODE_ENV": JSON.stringify("production"),
    },
    build: {
      outDir: path.resolve(rootDir, "dist/web"),
      emptyOutDir: true,
    },
  };
});
