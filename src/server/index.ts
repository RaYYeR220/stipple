import { serve } from '@hono/node-server';
import { createServer, getServerPort } from '@devvit/web/server';
import { createApp } from './app';
import { devvitDeps, resolveUsername } from './devvit';

const app = createApp(devvitDeps(), { middleware: [resolveUsername] });

serve({
  fetch: app.fetch,
  createServer,
  port: getServerPort(),
});
