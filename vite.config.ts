import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import { devvit } from '@devvit/start/vite';

/** Port of tools/dev-server.ts (the app on in-memory fakes). */
const DEV_API = 'http://localhost:8787';

/**
 * `@devvit/analytics/server/reddit` re-exports an Express telemetry router built at import time.
 * The server only needs the `telemetry` client, so resolve straight to that module and keep
 * Express out of the bundle (the alias bypasses the package's exports map).
 */
const telemetryOnly = {
  find: /^@devvit\/analytics\/server\/reddit$/,
  replacement: fileURLToPath(new URL('./node_modules/@devvit/analytics/server/reddit/telemetry.js', import.meta.url)),
};

export default defineConfig(({ command }) =>
  command === 'build'
    ? { plugins: [react(), tailwind(), devvit()], resolve: { alias: [telemetryOnly] } }
    : {
        // `npm run dev:local`: the devvit plugin only builds, so the dev server serves src/client
        // directly (/splash.html, /game.html) and proxies the API to the local fake server.
        root: 'src/client',
        plugins: [react(), tailwind()],
        server: {
          port: 5173,
          strictPort: true,
          // Trailing slashes: a bare '/api' prefix would also swallow the client module /api.ts.
          proxy: { '/api/': DEV_API, '/__dev/': DEV_API },
        },
      },
);
