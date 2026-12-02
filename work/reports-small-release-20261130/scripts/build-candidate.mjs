import { build } from 'vite';
import config from '../vite.config.ts';
// Use the reviewed TypeScript config directly; avoid a stale generated config.js.
await build({ ...config, configFile: false });
