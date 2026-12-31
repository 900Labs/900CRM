import { defaultClientConditions, defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sveltekit } from '@sveltejs/kit/vite';
import { svelteTesting } from '@testing-library/svelte/vite';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

// @see https://vitejs.dev/config/
export default defineConfig({
  plugins: [sveltekit(), svelteTesting()],
  // The Svelte plugin adds its own condition. Preserve Vite's browser
  // resolution so onMount runs in the desktop frontend and browser preview.
  resolve: { conditions: [...defaultClientConditions] },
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
