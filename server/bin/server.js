#!/usr/bin/env node
// Start the reference media server from environment variables (server/README.md).
import { readConfig, ConfigError } from '../src/config.js';
import { startServer } from '../src/start.js';

try {
  const { url } = await startServer(readConfig(process.env));
  process.stderr.write(`mailcraft media server on ${url}\n`);
} catch (e) {
  process.stderr.write(`mailcraft media server: ${e instanceof ConfigError ? e.message : e?.stack ?? e}\n`);
  process.exit(1);
}
