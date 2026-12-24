import { config } from './config.js';
import { disconnectDb } from './db/client.js';
import { seed } from './seed.js';
import { createApp } from './server.js';
import { failInterruptedCreations } from './stores/service.js';
import { dockerAvailable } from './stores/docker.js';

async function main(): Promise<void> {
  await seed();
  await failInterruptedCreations();

  const server = createApp().listen(config.PORT, async () => {
    console.log(`[boot] Shop Agent API on http://localhost:${config.PORT}`);
    console.log(`[boot] Model: ${config.ANTHROPIC_MODEL} (effort ${config.AGENT_EFFORT})`);
    console.log(`[boot] Docker for new WooCommerce shops: ${(await dockerAvailable()) ? 'available' : `not reachable at ${config.DOCKER_SOCKET}`}`);
  });
  // Agent turns that create a shop can run for minutes.
  server.requestTimeout = 0;

  const shutdown = async (signal: string) => {
    console.log(`[shutdown] ${signal}`);
    server.close();
    await disconnectDb();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[boot] Fatal startup error:', err);
  process.exit(1);
});
