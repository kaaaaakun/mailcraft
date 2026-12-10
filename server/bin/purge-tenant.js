#!/usr/bin/env node
// Delete every object of one tenant (incoming / public / index / trash). Usage: node bin/purge-tenant.js <tenant> --yes
import { readConfig } from '../src/config.js';
import { createMediaStore } from '../src/media.js';
import { createS3 } from '../src/s3.js';

const [tenant, yes] = process.argv.slice(2);
if (!tenant || yes !== '--yes') { process.stderr.write('usage: node bin/purge-tenant.js <tenant> --yes\n'); process.exit(2); }
const cfg = readConfig(process.env);
const store = createMediaStore({ ...cfg, s3: createS3(cfg.s3), audit: (e) => process.stdout.write(JSON.stringify({ ts: new Date().toISOString(), ...e }) + '\n') });
const n = await store.purgeTenant(tenant);
process.stderr.write(`deleted ${n} objects of tenant ${tenant}\n`);
