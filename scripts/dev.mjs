// Zero-dependency static dev server for Emberfall Isle.
// Usage: npm run dev   (PORT=xxxx to choose a port; picks the next free one if taken)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exec } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = {
	'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8', '.json': 'application/json', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json',
	'.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.md': 'text/plain; charset=utf-8',
	'.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
	let urlPath;
	try { urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
	let file = path.normalize(path.join(ROOT, urlPath));
	if (!file.startsWith(ROOT)) { res.writeHead(403).end('Forbidden'); return; }
	if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
	fs.readFile(file, (err, data) => {
		if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found'); return; }
		res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
		res.end(data);
	});
});

let port = Number(process.env.PORT) || 5173;
server.on('error', (e) => {
	if (e.code === 'EADDRINUSE' && !process.env.PORT) { port++; server.listen(port); }
	else { console.error(e.message); process.exit(1); }
});
server.on('listening', () => {
	const url = `http://localhost:${port}`;
	console.log(`\n  🔥 Emberfall Isle running at ${url}\n  Press Ctrl+C to stop.\n`);
	if (!process.env.NO_OPEN) {
		const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start ""' : 'xdg-open';
		exec(`${cmd} ${url}`, () => {});
	}
});
server.listen(port);
