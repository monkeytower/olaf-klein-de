import { defineConfig } from 'astro/config';

import tailwindcss from '@tailwindcss/vite';
import react from '@astrojs/react';
import cloudflare from '@astrojs/cloudflare';
import keystatic from '@keystatic/astro';

import markdoc from '@astrojs/markdoc';

// https://astro.build/config
export default defineConfig({
  // Pages are prerendered; /api/*, /keystatic and /docs run on the worker (prerender = false).
  output: 'static',
  // /impressum is served as /impressum (as on the node server), not redirected to /impressum/.
  build: { format: 'file' },
  security: {
    checkOrigin: false
  },
  vite: {
    plugins: [tailwindcss()]
  },

  integrations: [react(), keystatic(), markdoc()],
  adapter: cloudflare({ imageService: 'passthrough' })
});