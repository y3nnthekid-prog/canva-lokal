// Pembungkus REST Connect API lewat Canva CLI resmi (`canva api ...`).
// Login dilakukan user sendiri dengan `canva login` (OAuth di browser); server ini tidak pernah
// membaca atau menyimpan token. CLI mengembalikan satu objek JSON {ok, data, error, meta} di stdout.
// Catatan: CLI bisa keluar dengan kode 255 walau `ok: true`, jadi yang dipercaya hanya field `ok`.
import { spawn, execSync } from 'node:child_process';
import { existsSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let cliJs;
function cariCli() {
  if (cliJs) return cliJs;
  if (process.env.CANVA_CLI_JS && existsSync(process.env.CANVA_CLI_JS)) return (cliJs = process.env.CANVA_CLI_JS);
  const root = execSync('npm root -g', { encoding: 'utf8' }).trim();
  const p = join(root, '@canva', 'cli', 'cli.js');
  if (!existsSync(p)) throw new Error('Canva CLI belum terpasang: npm install -g @canva/cli@latest, lalu canva login');
  return (cliJs = p);
}

// args: array argumen setelah `canva`, mis. ['api', 'designs', 'get', 'DAF...']
export function canva(args, { body, timeoutMs = 120000 } = {}) {
  return new Promise((ok, fail) => {
    let dir;
    const a = [cariCli(), ...args, '--lite'];
    if (body !== undefined) {
      dir = mkdtempSync(join(tmpdir(), 'canva-lokal-'));
      const f = join(dir, 'body.json');
      writeFileSync(f, typeof body === 'string' ? body : JSON.stringify(body));
      a.push('--body', '@' + f);
    }
    const p = spawn(process.execPath, a, { windowsHide: true, env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', NODE_COMPILE_CACHE: process.env.NODE_COMPILE_CACHE || join(tmpdir(), 'canva-lokal-node-cache') } });
    let out = '', err = '';
    const t = setTimeout(() => { p.kill(); fail(new Error(`canva ${args.join(' ')}: timeout`)); }, timeoutMs);
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', () => {
      clearTimeout(t);
      if (dir) rmSync(dir, { recursive: true, force: true });
      const awal = out.indexOf('{');
      if (awal < 0) return fail(new Error(`canva ${args.slice(0, 3).join(' ')} tidak mengembalikan JSON: ${(err || out).slice(0, 400)}`));
      let j;
      try { j = JSON.parse(out.slice(awal)); } catch { return fail(new Error(`JSON CLI tidak terbaca: ${out.slice(0, 300)}`)); }
      if (!j.ok) {
        const e = new Error(`${j.error?.code || 'galat'}: ${j.error?.message || 'tanpa pesan'} (status ${j.meta?.status ?? '?'})`);
        e.detail = j;
        return fail(e);
      }
      ok(j.data);
    });
  });
}

const tidur = (ms) => new Promise((r) => setTimeout(r, ms));

// Poll job asinkron dengan backoff eksponensial sampai success/failed.
export async function tungguJob(argsGet, ambilJob = (d) => d.job, { batasMs = 300000 } = {}) {
  // tiap cek sudah memakan sekitar 4 dtk (CLI dibuka ulang), jadi jeda tambahan dibuat pendek
  let jeda = 500;
  const mulai = Date.now();
  for (;;) {
    const d = await canva(argsGet);
    const job = ambilJob(d);
    if (job?.status === 'success') return job;
    if (job?.status === 'failed') throw new Error(`job gagal: ${JSON.stringify(job.error || job).slice(0, 400)}`);
    if (Date.now() - mulai > batasMs) throw new Error(`job masih ${job?.status} setelah ${batasMs / 1000} dtk (id ${job?.id})`);
    await tidur(jeda);
    jeda = Math.min(jeda * 1.5, 2500);
  }
}

export async function unduh(url, tujuan) {
  const r = await fetch(url, { signal: AbortSignal.timeout(180000) });
  if (!r.ok) throw new Error(`unduh gagal ${r.status}`);
  writeFileSync(tujuan, Buffer.from(await r.arrayBuffer()));
  return tujuan;
}
