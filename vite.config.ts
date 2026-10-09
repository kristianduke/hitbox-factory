/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
// @ts-expect-error type error without @types/node package
import process from "node:process";
// @ts-expect-error type error without @types/node package
import net from "node:net";
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin';
import { playwright } from '@vitest/browser-playwright';
const dirname = path.dirname(fileURLToPath(import.meta.url));

// More info at: https://storybook.js.org/docs/next/writing-tests/integrations/vitest-addon
const host = process.env.TAURI_DEV_HOST;

// Asks the OS for a free loopback port. The OS never hands out a reserved one,
// so this can't hit the EACCES that fixed ports in VPN/Windows ranges do.
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.unref();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

async function storybookTestPort(): Promise<number> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await freePort();
    } catch {
      // try again
    }
  }
  // Last resort: a fixed port clear of the reserved ranges.
  return 51315;
}

const fixedTestPort = Number(process.env.STORYBOOK_TEST_PORT) || undefined;

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [react(), tailwindcss()],
  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    // PORT lets a run profile start a card's worktree build beside the main one
    // (its devUrl comes in through TAURI_CONFIG); otherwise Tauri's fixed 1420.
    port: Number(process.env.PORT) || 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? {
      protocol: "ws",
      host,
      port: 1421
    } : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"]
    }
  },
  test: {
    projects: [{
      extends: true,
      plugins: [
      // The plugin will run tests for the stories defined in your Storybook config
      // See options at: https://storybook.js.org/docs/next/writing-tests/integrations/vitest-addon#storybooktest
      storybookTest({
        configDir: path.join(dirname, '.storybook')
      })],
      test: {
        name: 'storybook',
        // The browser test server's port. STORYBOOK_TEST_PORT pins it; otherwise
        // each run takes a free port from the OS, so parallel worktrees don't
        // clash. Not Vitest's default (63315): VPN clients and Windows reserve
        // ports in that range, and runs fail to start with EACCES.
        api: {
          // Same loopback address the probe checked.
          host: '127.0.0.1',
          port: fixedTestPort ?? await storybookTestPort(),
          strictPort: fixedTestPort !== undefined
        },
        browser: {
          enabled: true,
          headless: true,
          provider: playwright({}),
          instances: [{
            browser: 'chromium'
          }]
        }
      }
    }]
  }
}));