import { build } from 'vite';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';

// Compile test entry points once. No development dependency discovery or HMR
// can restart a fixture halfway through lifecycle and preservation assertions.
export async function createServer(config) {
  const directory = path.resolve(config.cacheDir, 'compiled');
  await build({ configFile: false, root: process.cwd(), publicDir: false, envDir: directory + '/no-env',
    resolve: config.resolve, plugins: config.plugins, esbuild: { jsx: 'automatic' }, logLevel: 'error',
    build: { outDir: directory, emptyOutDir: true, target: 'esnext' },
  });
  const types = { '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.html': 'text/html' };
  const middleware = [];
  for (const plugin of config.plugins ?? []) {
    if (typeof plugin.configureServer === 'function') plugin.configureServer({ middlewares: { use(prefix, handler) {
      middleware.push(typeof prefix === 'function' ? { prefix: '/', handler: prefix } : { prefix, handler });
    } } });
  }
  const server = http.createServer(async (req, res) => {
    const route = middleware.find(item => req.url.startsWith(item.prefix));
    if (route) {
      req.url = '/' + req.url.slice(route.prefix.length).replace(/^\//, '');
      try { await route.handler(req, res); } catch { res.writeHead(500); res.end(); }
      return;
    }
    const name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    let file = path.join(directory, name === '/' ? 'index.html' : name);
    const relative = path.relative(directory, file);
    if (relative.startsWith('..') || path.isAbsolute(relative)) { res.writeHead(403); res.end(); return; }
    try {
      let data;
      try { data = await fs.readFile(file); }
      catch { if (path.extname(name)) { res.writeHead(404); res.end(); return; } file = directory + '/index.html'; data = await fs.readFile(file); }
      res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream'); res.end(data);
    } catch { res.writeHead(500); res.end(); }
  });
  return {
    httpServer: server,
    listen: () => new Promise(resolve => server.listen(0, '127.0.0.1', resolve)),
    close: () => new Promise(resolve => server.close(resolve)),
  };
}
