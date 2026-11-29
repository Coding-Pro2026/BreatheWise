// Serves dist/ like Netlify: applies public/_headers rules and the SPA _redirects fallback.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

export function startStatic(distInput: string, port: number): Promise<http.Server> {
  const distDir = path.resolve(distInput);
  const rules: Array<{ pattern: string; headers: Array<[string, string]> }> = [];
  let current: { pattern: string; headers: Array<[string, string]> } | null = null;
  for (const line of fs.readFileSync(path.join(distDir, '_headers'), 'utf8').split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      current = { pattern: line.trim(), headers: [] };
      rules.push(current);
    } else if (current) {
      const i = line.indexOf(':');
      current.headers.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]);
    }
  }
  const matches = (pattern: string, p: string) =>
    pattern.endsWith('*') ? p.startsWith(pattern.slice(0, -1)) : p === pattern;
  const types: Record<string, string> = {
    '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.json': 'application/json',
  };
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url || '/', 'http://x').pathname);
    let file = path.join(distDir, p);
    if (!file.startsWith(distDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      p = '/index.html'; // SPA fallback from _redirects
      file = path.join(distDir, 'index.html');
    }
    for (const r of rules) if (matches(r.pattern, p)) for (const [k, v] of r.headers) res.setHeader(k, v);
    res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    res.end(fs.readFileSync(file));
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}
