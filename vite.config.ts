/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import process from "node:process";
import path from "node:path";

const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@/components/ui/skeleton": path.resolve(
        import.meta.dirname,
        "./src/components/ui/Skeleton.tsx"
      ),
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || true,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
  worker: {
    format: "es",
  },
  optimizeDeps: {
    entries: ["index.html", "splash.html"],
  },
  build: {
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      input: {
        main: path.resolve(import.meta.dirname, "index.html"),
        splash: path.resolve(import.meta.dirname, "splash.html"),
      },
      output: {
        manualChunks(id) {
          if (id.includes("node_modules")) {
            if (id.includes("pdfjs-dist")) return "vendor-pdfjs";
            if (
              id.includes("xyflow") ||
              id.includes("d3-") ||
              id.includes("zustand")
            ) {
              return "vendor-xyflow";
            }
            if (id.includes("elkjs")) {
              return "vendor-elk";
            }
            if (
              id.includes("three") ||
              id.includes("@react-three") ||
              id.includes("thinking-orbs")
            ) {
              return "vendor-three";
            }
            if (id.includes("framer-motion") || id.includes("/motion/") || id.includes("gsap")) {
              return "vendor-motion";
            }
            if (id.includes("lucide-react") || id.includes("react-icons")) {
              return "vendor-icons";
            }
            if (id.includes("@tauri-apps")) {
              return "vendor-tauri";
            }
            if (id.includes("react-dom") || id.includes("/react/")) {
              return "vendor-react";
            }
          }
          if (id.includes("/src/features/publish-guide/")) return "feature-publish-guide";
          if (id.includes("/src/features/paper-orchestra/")) return "feature-paper-orchestra";
          if (id.includes("/src/features/discover/")) return "feature-discover";
          if (
            id.includes("/src/features/projects/cpm/CPMNetwork") ||
            id.includes("/src/features/projects/cpm/hooks/useCPMGraph") ||
            id.includes("/src/features/projects/cpm/utils/graphTransform") ||
            id.includes("/src/features/projects/cpm/utils/graphLayout") ||
            id.includes("/src/features/projects/cpm/components/CPMTaskNode") ||
            id.includes("/src/features/projects/cpm/components/CPMCompactNode") ||
            id.includes("/src/features/projects/cpm/components/CPMStartNode") ||
            id.includes("/src/features/projects/cpm/components/CPMFinishNode") ||
            id.includes("/src/features/projects/cpm/components/CPMDependencyEdge") ||
            id.includes("/src/features/projects/cpm/components/CPMGraphToolbar")
          ) {
            return "feature-cpm-network";
          }
          if (id.includes("/src/features/projects/cpm/")) return "feature-cpm";
        },
      },
    },
  },
  test: {
    globals: true,
    environment: "jsdom",
    setupFiles: "./src/test/setup.ts",
    testTimeout: 15000,
    coverage: {
      provider: "v8",
    },
  },
});
