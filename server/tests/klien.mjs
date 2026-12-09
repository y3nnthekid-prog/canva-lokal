// Klien uji: panggil alat MCP canva-lokal seperti Claude memanggilnya.
// pakai: node tests/klien.mjs <alat> '<json argumen>' [simpan-gambar.jpg]
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const here = dirname(fileURLToPath(import.meta.url));
const t = new StdioClientTransport({ command: process.execPath, args: [join(here, '..', 'src', 'index.js')] });
const c = new Client({ name: 'uji', version: '0' });
await c.connect(t);
if (process.argv[2] === '--daftar') { console.log((await c.listTools()).tools.map((x) => x.name).join('\n')); process.exit(0); }
const r = await c.callTool({ name: process.argv[2], arguments: JSON.parse(process.argv[3] || '{}') }, undefined, { timeout: 600000 });
for (const isi of r.content) {
  if (isi.type === 'text') console.log(isi.text.length > 6000 ? isi.text.slice(0, 6000) + '\n...[dipotong]' : isi.text);
  else if (isi.type === 'image') { const f = process.argv[4] || join(here, 'gambar-terakhir.' + (isi.mimeType.includes('png') ? 'png' : 'jpg')); writeFileSync(f, Buffer.from(isi.data, 'base64')); console.log('[gambar] ' + f); }
}
if (r.isError) process.exitCode = 1;
await c.close();
