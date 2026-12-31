import { defaultClientConditions, defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { svelteTesting } from '@testing-library/svelte/vite';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

// @see https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    sveltekit({
      // Keep the static fallback used by the desktop shell.
      adapter: adapter({ fallback: 'index.html', strict: false }),
      // The offline desktop app has its own update flow.
      version: { pollInterval: 0 },
      preprocess: vitePreprocess({ script: true, style: false }),
    }),
    svelteTesting(),
  ],
  // Preserve the Vite 6 targets for older installed webviews.
  build: { target: ['es2020', 'edge88', 'firefox78', 'chrome87', 'safari14'] },
  // The Svelte plugin adds its own condition. Preserve Vite's browser
  // resolution so onMount runs in the desktop frontend and browser preview.
  resolve: {
    alias: { $lib: fileURLToPath(new URL('./src/lib', import.meta.url)) },
    conditions: [...defaultClientConditions],
  },
  define: { __APP_VERSION__: JSON.stringify(version) },

  // Prevent vite from obscuring Rust errors
  clearScreen: false,

  // Tauri expects a fixed port; fail if it's in use
  server: {
    port: 1420,
    strictPort: true,
    // The shared brand asset lives outside SvelteKit's source directories.
    fs: { allow: [fileURLToPath(new URL('./src-tauri/icons/app-icon.svg', import.meta.url))] },
    watch: {
      // Tell vite to ignore watching `src-tauri`
      ignored: ['**/src-tauri/**'],
    },
  },
});
