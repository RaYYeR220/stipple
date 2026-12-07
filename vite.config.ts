import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import { devvit } from '@devvit/start/vite';

/** Port of tools/dev-server.ts (the app on in-memory fakes). */
const DEV_API = 'http://localhost:8787';

export default defineConfig(({ command }) =>
  command === 'build'
    ? { plugins: [react(), tailwind(), devvit()] }
    : {
        // `npm run dev:local`: the devvit plugin only builds, so the dev server serves src/client
        // directly (/splash.html, /game.html) and proxies the API to the local fake server.
        root: 'src/client',
        plugins: [react(), tailwind()],
        server: {
          port: 5173,
          strictPort: true,
          proxy: { '/api': DEV_API, '/__dev': DEV_API },
        },
      },
);
