import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

// Dev-only: POST a PNG data URL to /__shot?name=x and it is saved to .shots/x.png.
// Used to check renders when the browser window is not on screen.
const shots = {
  name: 'dev-shots',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use('/__shot', (req, res) => {
      if (req.method !== 'POST') return res.end();
      const name = (new URL(req.url, 'http://x').searchParams.get('name') || 'shot').replace(/[^\w-]/g, '');
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const dir = path.resolve('.shots');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(body.split(',')[1], 'base64'));
        res.end('ok');
      });
    });
    server.middlewares.use('/__bench', (req, res) => {
      if (req.method !== 'POST') return res.end();
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        fs.mkdirSync(path.resolve('.shots'), { recursive: true });
        fs.writeFileSync(path.resolve('.shots', 'bench.json'), body);
        res.end('ok');
      });
    });
  },
};

export default defineConfig({ plugins: [shots] });
