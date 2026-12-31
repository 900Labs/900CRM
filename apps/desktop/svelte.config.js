import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

/** @type {import('@sveltejs/kit').Config} */
const config = {
  // Strip TypeScript optional parameters before Rollup parses the generated JS.
  preprocess: vitePreprocess({ script: true, style: false }),

  kit: {
    // Static adapter for Tauri — builds to 'build/' directory.
    adapter: adapter({
      fallback: 'index.html',
      strict: false,
    }),
  },
};

export default config;
