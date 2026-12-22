import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// https://v2.tauri.app/start/frontend/vite/
const host = process.env.TAURI_DEV_HOST;

/** Bytes of script the app may load before it can draw its first frame. */
const startupBudget = 2_400_000;

/**
 * Fails the build when the script loaded at startup outgrows its budget, or when it
 * includes the platform only tests use. The usual cause is a dialog or panel that is
 * imported directly where it should be `lazy()`.
 */
function startupSize(): Plugin {
  return {
    name: "mint-startup-size",
    apply: "build",
    generateBundle(_, bundle) {
      const app = Object.values(bundle).find(
        (file) => file.type === "chunk" && file.isEntry && file.name === "main",
      );
      const startup = new Set([app?.fileName]);
      let bytes = 0;
      for (const fileName of startup) {
        const chunk = fileName ? bundle[fileName] : undefined;
        if (chunk?.type !== "chunk") continue;
        bytes += Buffer.byteLength(chunk.code);
        for (const imported of chunk.imports) startup.add(imported);
        if (chunk.moduleIds.some((id) => id.endsWith("/src/platform/memory.ts")))
          this.error("The app loads the in-memory platform, which only tests use, at startup.");
      }
      if (bytes === 0) this.error("Found no startup script to measure.");
      if (bytes > startupBudget && this.environment.config.build.minify)
        this.error(
          `The app loads ${bytes} bytes of script at startup; the budget is ${startupBudget}.`,
        );
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), startupSize()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  envPrefix: ["VITE_", "TAURI_ENV_*"],
  build: {
    target: "es2022",
    minify: !process.env.TAURI_ENV_DEBUG,
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
    // The app, and the print window PDF export opens (src/print/main.ts).
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("index.html", import.meta.url)),
        preview: fileURLToPath(new URL("pdf-preview.html", import.meta.url)),
        print: fileURLToPath(new URL("print.html", import.meta.url)),
      },
    },
  },
});
