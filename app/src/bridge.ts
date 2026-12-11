/* eslint-disable @typescript-eslint/no-explicit-any */
// Jembatan canva-lokal.
//
// App ini memasang `window.__canvaLokal` di frame-nya. Server MCP lokal menemukan frame ini
// lewat Chrome DevTools Protocol (aplikasi desktop Canva atau browser yang dibuka dengan
// --remote-debugging-port) lalu memanggil fungsi di sini dengan Runtime.evaluate.
// Evaluasi DevTools tidak terkena CSP app, jadi app tidak perlu membuka jaringan apa pun.
//
// Aturan penting Design Editing API (hasil uji):
// - indeks 0 di page.elements = lapisan PALING BAWAH; insertBefore(undefined, x) = taruh paling atas.
// - elemen tidak punya ID; dialamatkan dengan indeks ("3") atau jalur grup ("3.1").
// - satu sesi openDesign kedaluwarsa 1 menit; 10 open dan 10 sync per 10 detik.
import * as design from "@canva/design";
import * as asset from "@canva/asset";
import * as platform from "@canva/platform";
import * as user from "@canva/user";

const VERSI = "0.4.6";

// Canva: satu sesi openDesign pada satu waktu, maksimal 10 pembukaan dan 10 sync per 10 detik.
// Ulangi HANYA bila sesi belum sempat mulai; mengulang sesi yang sudah jalan bisa menggandakan elemen.
const tidur = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function bukaSesi(opsi: Any, kerja: (s: Any) => Promise<void>) {
  const batas = Date.now() + 75000;
  for (let jeda = 250; ; jeda = Math.min(jeda * 1.6, 2000)) {
    let mulai = false;
    try {
      return await design.openDesign(opsi, async (s: Any) => {
        mulai = true;
        await kerja(s);
      });
    } catch (e) {
      const sementara = /already open|rate.?limit/i.test((e as Error).message);
      if (mulai || !sementara || Date.now() > batas) throw e;
      await tidur(jeda);
    }
  }
}
type Any = any;

const log: { t: number; ringkas: string; ok: boolean }[] = [];
const pendengar = new Set<() => void>();
const catat = (ringkas: string, ok: boolean) => {
  log.unshift({ t: Date.now(), ringkas, ok });
  log.length = Math.min(log.length, 30);
  pendengar.forEach((f) => f());
};

// ---------------------------------------------------------------- serialisasi
const bulat = (n: number) => Math.round(n * 100) / 100;

function serialisasiIsi(fill: Any) {
  if (!fill) return undefined;
  const out: Any = {};
  const c = fill.colorContainer?.ref;
  if (c) out.warna = c.type === "solid" ? c.color : c.type;
  const m = fill.mediaContainer?.ref;
  if (m)
    out.media =
      m.type === "image"
        ? { gambar: m.imageRef, flipX: m.flipX, flipY: m.flipY }
        : { video: m.videoRef };
  return Object.keys(out).length ? out : undefined;
}

function serialisasiTeks(text: Any) {
  try {
    const regions = text.readTextRegions();
    return {
      plain: text.readPlaintext(),
      regions: regions.map((r: Any) => ({
        text: r.text,
        format: r.formatting,
      })),
    };
  } catch (e) {
    return { galat: String(e) };
  }
}

function serialisasiElemen(el: Any, jalur: string): Any {
  const dasar: Any = {
    i: jalur,
    type: el.type,
    top: bulat(el.top),
    left: bulat(el.left),
    width: bulat(el.width),
    height: bulat(el.height),
    rotation: bulat(el.rotation ?? 0),
    transparency: bulat(el.transparency ?? 0),
    locked: el.locked,
  };
  switch (el.type) {
    case "text":
      dasar.text = serialisasiTeks(el.text);
      break;
    case "rect":
      dasar.fill = serialisasiIsi(el.fill);
      if (el.stroke)
        dasar.stroke = {
          weight: el.stroke.weight,
          warna: el.stroke.colorContainer?.ref?.color,
        };
      break;
    case "shape":
      dasar.viewBox = el.viewBox;
      dasar.paths = el.paths.toArray().map((p: Any) => ({
        d: p.d,
        fill: serialisasiIsi(p.fill),
        stroke: p.stroke
          ? {
              weight: p.stroke.weight,
              warna: p.stroke.colorContainer?.ref?.color,
            }
          : undefined,
      }));
      break;
    case "group":
      dasar.isi = el.contents
        .toArray()
        .map((c: Any, j: number) => serialisasiElemen(c, `${jalur}.${j}`));
      break;
    case "embed":
      dasar.url = el.url;
      break;
    default:
      break;
  }
  return dasar;
}

function serialisasiHalaman(page: Any, nomor?: number) {
  if (page.type !== "absolute")
    return { nomor, type: page.type, didukung: false };
  return {
    nomor,
    id: page.id,
    type: page.type,
    locked: page.locked,
    dimensi: page.dimensions,
    latar: serialisasiIsi(page.background),
    elemen: page.elements
      .toArray()
      .map((e: Any, i: number) => serialisasiElemen(e, String(i))),
  };
}

// ---------------------------------------------------------------- pencarian elemen
function cariElemen(page: Any, target: string | number): Any {
  const bagian = String(target).split(".").map(Number);
  let daftar = page.elements.toArray();
  let el: Any;
  for (let k = 0; k < bagian.length; k++) {
    const idx = bagian[k] as number;
    el = daftar[idx];
    if (!el)
      throw new Error(
        `Elemen "${target}" tidak ada (indeks ${idx} dari ${daftar.length})`,
      );
    if (k < bagian.length - 1) {
      if (el.type !== "group")
        throw new Error(
          `Elemen "${bagian.slice(0, k + 1).join(".")}" bukan grup`,
        );
      daftar = el.contents.toArray();
    }
  }
  return el;
}

// Pemilih: indeks/jalur ("3", "3.1") atau { cariTeks: "Judul" } / { type: "rect", nth: 0 }
// Elemen yang dibuat op sebelumnya dalam batch yang sama: target "@3" = hasil op #3.
// Lebih aman daripada indeks, karena indeks bergeser bila halaman sudah berisi elemen.
const batch: {
  dibuat: Any[];
  op: number;
  sidik?: Any[];
} = {
  dibuat: [],
  op: 0,
};
const catatDibuat = (el: Any) => {
  batch.dibuat[batch.op] = el;
  return el;
};

// Jalur "i" atau "i.j" sebuah elemen (dipakai membawa rujukan @n ke sesi berikutnya).
function jalurDari(page: Any, el: Any): string | undefined {
  const atas = page.elements.toArray();
  for (const [i, e] of atas.entries()) {
    if (e === el) return String(i);
    if (e.type === "group") {
      const j = e.contents.toArray().indexOf(el);
      if (j >= 0) return `${i}.${j}`;
    }
  }
  return undefined;
}
function cobaCari(page: Any, jalur: string): Any {
  try {
    return cariElemen(page, jalur);
  } catch {
    return undefined;
  }
}

// Sidik elemen: cadangan bila identitas objek tidak bertahan melewati grup/pisah_grup.
function sidikDari(el: Any): Any {
  try {
    const r = (n: number) => Math.round(n);
    return {
      type: el.type,
      top: r(el.top),
      left: r(el.left),
      width: r(el.width),
      height: r(el.height),
      plain: el.type === "text" ? el.text.readPlaintext() : undefined,
    };
  } catch {
    return undefined;
  }
}
const cocokSidik = (el: Any, sd: Any) => {
  const a = sidikDari(el);
  return (
    !!a &&
    !!sd &&
    a.type === sd.type &&
    a.plain === sd.plain &&
    (a.type === "text"
      ? ["top", "left", "width"]
      : ["top", "left", "width", "height"]
    ).every((k) => Math.abs(a[k] - sd[k]) <= 1)
  );
};
function pulihkan(page: Any, j: Any): Any {
  if (!j) return undefined;
  const el = j.jalur !== undefined ? cobaCari(page, j.jalur) : undefined;
  if (el && (!j.sidik || cocokSidik(el, j.sidik))) return el;
  if (!j.sidik) return el;
  return page.elements.toArray().find((e: Any) => cocokSidik(e, j.sidik));
}

function pilih(page: Any, target: Any): Any {
  if (target == null) throw new Error("target wajib");
  if (typeof target === "string" && target.startsWith("@")) {
    const el = batch.dibuat[Number(target.slice(1))];
    if (!el)
      throw new Error(
        `Tidak ada elemen hasil op #${target.slice(1)} di batch ini`,
      );
    return el;
  }
  if (typeof target === "string" || typeof target === "number")
    return cariElemen(page, target);
  const semua: Any[] = [];
  const kumpul = (daftar: Any[]) =>
    daftar.forEach((e: Any) => {
      semua.push(e);
      if (e.type === "group") kumpul(e.contents.toArray());
    });
  kumpul(page.elements.toArray());
  let cocok = semua;
  if (target.type) cocok = cocok.filter((e) => e.type === target.type);
  if (target.cariTeks)
    cocok = cocok.filter(
      (e) =>
        e.type === "text" && e.text.readPlaintext().includes(target.cariTeks),
    );
  const el = cocok[target.nth ?? 0];
  if (!el) throw new Error(`Tidak ada elemen cocok ${JSON.stringify(target)}`);
  return el;
}

// ---------------------------------------------------------------- font & gambar
const cacheFont = new Map<string, Any>();
// nama font yang diminta -> font pengganti, supaya penggantian tidak terjadi diam-diam
const fontDiganti = new Map<string, string>();
function peringatanFont(ops: Any): string[] {
  const diminta = new Set<string>();
  JSON.stringify(ops, (k, v) => {
    if (k === "font" && typeof v === "string") diminta.add(v.toLowerCase());
    return v;
  });
  return [...fontDiganti]
    .filter(([k]) => diminta.has(k))
    .map(
      ([k, v]) =>
        `font "${k}" tidak ada di Canva, diganti "${v}"; cek dengan canva_cari_font`,
    );
}
async function cariFont(nama: string): Promise<Any> {
  const kunci = nama.toLowerCase();
  if (cacheFont.has(kunci)) return cacheFont.get(kunci);
  const it = (await asset.searchFonts({ query: nama })).pages[
    Symbol.asyncIterator
  ]();
  const hal = ((await it.next()).value || []) as Any[];
  const tepat = hal.find((f) => f.name.toLowerCase() === kunci) || hal[0];
  if (!tepat)
    throw new Error(
      `Font "${nama}" tidak ditemukan (font Pro tidak bisa dipakai app)`,
    );
  if (tepat.name.toLowerCase() !== kunci) fontDiganti.set(kunci, tepat.name);
  cacheFont.set(kunci, tepat);
  return tepat;
}

const cacheGambar = new Map<string, string>();
async function unggahGambar(sumber: Any): Promise<string> {
  // sumber: imageRef (string) | dataUrl (string) | { ref } | { dataUrl|url, mimeType?, width?, height?, nama? }
  if (typeof sumber === "string")
    sumber =
      sumber.startsWith("data:") || sumber.startsWith("http")
        ? { url: sumber }
        : { ref: sumber };
  if (sumber.ref) return sumber.ref;
  const url = sumber.dataUrl || sumber.url;
  const kunci =
    url.length > 200 ? url.slice(0, 120) + url.length + url.slice(-60) : url;
  const ada = cacheGambar.get(kunci);
  if (ada) return ada;
  const mimeType =
    sumber.mimeType || (url.match(/^data:([^;,]+)/)?.[1] ?? "image/png");
  const up = await asset.upload({
    type: "image",
    mimeType,
    url,
    thumbnailUrl: sumber.thumbnailUrl || url,
    aiDisclosure: sumber.aiDisclosure || "none",
    width: sumber.width,
    height: sumber.height,
    name: sumber.nama,
  } as Any);
  await up.whenUploaded();
  cacheGambar.set(kunci, up.ref);
  return up.ref;
}

async function isiDari(spec: Any): Promise<Any> {
  // spec: { warna: "#hex" } | { gambar: sumber, flipX?, flipY? }
  if (!spec) return undefined;
  if (spec.gambar)
    return {
      mediaContainer: {
        type: "image",
        imageRef: await unggahGambar(spec.gambar),
        flipX: !!spec.flipX,
        flipY: !!spec.flipY,
      },
    };
  if (spec.warna)
    return { colorContainer: { type: "solid", color: spec.warna } };
  return undefined;
}

async function terapkanIsi(fill: Any, spec: Any) {
  if (spec.warna !== undefined)
    fill.colorContainer.set(
      spec.warna ? { type: "solid", color: spec.warna } : undefined,
    );
  if (spec.gambar !== undefined) {
    fill.mediaContainer.set(
      spec.gambar
        ? {
            type: "image",
            imageRef: await unggahGambar(spec.gambar),
            flipX: !!spec.flipX,
            flipY: !!spec.flipY,
          }
        : undefined,
    );
  }
}

// ---------------------------------------------------------------- teks
const INLINE = [
  "color",
  "fontWeight",
  "fontStyle",
  "decoration",
  "strikethrough",
  "link",
];
const PARA = [
  "font",
  "fontRef",
  "fontSize",
  "textAlign",
  "listLevel",
  "listMarker",
  "lineHeightEm",
  "letterSpacingEm",
  ...INLINE,
];
const ambilInline = (f: Any) =>
  f
    ? Object.fromEntries(Object.entries(f).filter(([k]) => INLINE.includes(k)))
    : undefined;
const pilihParagraf = (op: Any) => {
  const o = Object.fromEntries(
    Object.entries(op).filter(([k]) => PARA.includes(k)),
  );
  return Object.keys(o).length ? o : undefined;
};

async function formatParagraf(f: Any) {
  if (!f) return undefined;
  const out: Any = { ...f };
  if (f.font) {
    out.fontRef = (await cariFont(f.font)).ref;
    delete out.font;
  }
  return out;
}

// RichtextRange dari { text } atau { runs: [{text, ...format inline}] } + format paragraf
async function bangunTeks(helpers: Any, op: Any) {
  const r = helpers.elementStateBuilder.createRichtextRange();
  const runs: Any[] = op.runs || [{ text: op.text ?? "" }];
  for (const run of runs)
    r.appendText(run.text, ambilInline({ ...op, ...run }));
  const panjang = r.readPlaintext().length;
  const para = await formatParagraf(op.paragraf || pilihParagraf(op));
  if (para && panjang) r.formatParagraph({ index: 0, length: panjang }, para);
  // format inline per run (warna/tebal per potongan)
  let pos = 0;
  for (const run of runs) {
    const inl = ambilInline(run);
    if (inl && Object.keys(inl).length)
      r.formatText({ index: pos, length: run.text.length }, inl);
    pos += run.text.length;
  }
  return r;
}

function rentang(text: Any, op: Any) {
  const plain: string = text.readPlaintext();
  if (op.rentang) return op.rentang; // {index, length}
  if (op.cocok) {
    const i = plain.indexOf(op.cocok);
    if (i < 0) throw new Error(`Teks "${op.cocok}" tidak ada di elemen`);
    return { index: i, length: op.cocok.length };
  }
  return { index: 0, length: plain.length };
}

// ---------------------------------------------------------------- z-order
function sisipkan(page: Any, state: Any, z: Any) {
  const els = page.elements;
  if (z === undefined || z === "atas")
    return els.insertBefore(undefined, state); // paling atas
  if (z === "bawah") return els.insertAfter(undefined, state);
  if (z.diAtas !== undefined)
    return els.insertAfter(pilih(page, z.diAtas), state);
  if (z.diBawah !== undefined)
    return els.insertBefore(pilih(page, z.diBawah), state);
  throw new Error("z tidak dikenal: " + JSON.stringify(z));
}
function pindahZ(page: Any, el: Any, z: Any) {
  const els = page.elements;
  if (z === "atas") return els.moveBefore(undefined, el);
  if (z === "bawah") return els.moveAfter(undefined, el);
  if (z.diAtas !== undefined) return els.moveAfter(pilih(page, z.diAtas), el);
  if (z.diBawah !== undefined)
    return els.moveBefore(pilih(page, z.diBawah), el);
  throw new Error("z tidak dikenal: " + JSON.stringify(z));
}
const indeksDari = (page: Any, el: Any) => page.elements.toArray().indexOf(el);

// ---------------------------------------------------------------- operasi
// ---------------------------------------------------------------- pas teks
// Teks pengganti yang lebih panjang bisa melebar keluar pil/kotak. Dengan op.pas, ukuran awal
// dicatat sebelum diganti; setelah sync (lebar teks baru akurat hanya setelah disimpan),
// huruf diperkecil seperlunya dan teks ditengahkan ulang pada kotak asalnya.
const antrianPas: Any[] = [];
function ukurAwal(el: Any, page: Any) {
  const reg = el.text.readTextRegions();
  // wadah = bentuk/persegi terkecil di bawah teks yang memuat titik tengahnya (mis. pil hijau)
  const atas = page.elements.toArray();
  const grup = atas.find(
    (g: Any) => g.type === "group" && g.contents.toArray().includes(el),
  );
  const saudara: Any[] = grup ? grup.contents.toArray() : atas;
  const cx = el.left + el.width / 2;
  const cy = el.top + el.height / 2;
  const lebarHal = page.dimensions?.width ?? 1e9;
  const wadah = saudara
    .slice(0, Math.max(0, saudara.indexOf(el)))
    .filter(
      (e: Any) =>
        (e.type === "rect" || e.type === "shape") &&
        e.left <= cx &&
        e.left + e.width >= cx &&
        e.top <= cy &&
        e.top + e.height >= cy &&
        e.width < lebarHal * 0.97,
    )
    .sort((a: Any, b: Any) => a.width * a.height - b.width * b.height)[0];
  // tanpa wadah: boleh melebar sampai jarak tepi halaman yang sama di kiri dan kanan
  const tepi = Math.max(0, Math.min(el.left, lebarHal - el.left - el.width));
  return {
    el,
    w: el.width,
    h: el.height,
    left: el.left,
    top: el.top,
    batasW: wadah ? wadah.width * 0.9 : Math.max(el.width, lebarHal - 2 * tepi),
    // kotak teks selebar wadah: satu baris penuh akan menempel tepi, beri jarak
    rapat: !!wadah && el.width > wadah.width * 0.93,
    fs: reg[0]?.formatting?.fontSize,
    wadahL: wadah?.left,
    wadahW: wadah?.width,
    align: reg[0]?.formatting?.textAlign ?? "start",
  };
}

async function jalankanOp(op: Any, page: Any, helpers: Any): Promise<Any> {
  const b = helpers.elementStateBuilder;
  const posisi = (o: Any) => ({
    top: o.top ?? 0,
    left: o.left ?? 0,
    rotation: o.rotation,
    transparency: o.transparency,
  });
  const garis = (g: Any) =>
    g
      ? {
          weight: g.tebal ?? 2,
          colorContainer: { type: "solid", color: g.warna ?? "#000000" },
        }
      : undefined;
  switch (op.op) {
    case "tambah_teks": {
      const r = await bangunTeks(helpers, op);
      const el = catatDibuat(
        sisipkan(
          page,
          b.createTextElement({
            ...posisi(op),
            width: op.width ?? 300,
            text: { regions: r.readTextRegions() },
          }),
          op.z,
        ),
      );
      return {
        i: String(indeksDari(page, el)),
        width: el.width,
        height: el.height,
      };
    }
    case "tambah_persegi": {
      const fill = await isiDari(
        op.isi ??
          (op.warna
            ? { warna: op.warna }
            : op.gambar
              ? { gambar: op.gambar }
              : undefined),
      );
      const el = catatDibuat(
        sisipkan(
          page,
          b.createRectElement({
            ...posisi(op),
            width: op.width,
            height: op.height,
            fill,
            stroke: garis(op.garis),
          }),
          op.z,
        ),
      );
      return { i: String(indeksDari(page, el)) };
    }
    case "tambah_bentuk": {
      const paths = [];
      for (const p of op.paths) {
        paths.push({
          d: p.d,
          fill: (await isiDari(
            p.isi ?? (p.warna ? { warna: p.warna } : undefined),
          )) ?? { colorContainer: { type: "solid", color: "#000000" } },
          stroke: garis(p.garis),
        });
      }
      const el = catatDibuat(
        sisipkan(
          page,
          b.createShapeElement({
            ...posisi(op),
            width: op.width,
            height: op.height,
            viewBox: op.viewBox,
            paths,
          }),
          op.z,
        ),
      );
      return { i: String(indeksDari(page, el)) };
    }
    case "tambah_embed": {
      const el = catatDibuat(
        sisipkan(
          page,
          b.createEmbedElement({
            ...posisi(op),
            width: op.width,
            height: op.height,
            url: op.url,
          }),
          op.z,
        ),
      );
      return { i: String(indeksDari(page, el)) };
    }
    case "ubah": {
      const el = pilih(page, op.target);
      const s = op.set || {};
      for (const k of ["top", "left", "rotation", "transparency"])
        if (s[k] !== undefined) el[k] = s[k];
      if (s.isi && el.fill) await terapkanIsi(el.fill, s.isi);
      if (s.isi && el.type === "shape")
        for (const p of el.paths.toArray()) await terapkanIsi(p.fill, s.isi);
      if (s.garis && el.stroke) {
        if (s.garis.tebal !== undefined) el.stroke.weight = s.garis.tebal;
        if (s.garis.warna)
          el.stroke.colorContainer.set({ type: "solid", color: s.garis.warna });
      }
      if (s.width !== undefined || s.height !== undefined)
        return ubahUkuran(page, helpers, el, s);
      return { ok: true };
    }
    case "ganti_teks": {
      const el = pilih(page, op.target);
      if (el.type !== "text") throw new Error("target bukan teks");
      if (op.pas) antrianPas.push(ukurAwal(el, page));
      el.text.replaceText(
        rentang(el.text, op),
        op.text,
        ambilInline(op.format),
      );
      return { plain: el.text.readPlaintext() };
    }
    case "format_teks": {
      const el = pilih(page, op.target);
      if (el.type !== "text") throw new Error("target bukan teks");
      const rg = rentang(el.text, op);
      const para = await formatParagraf(op.paragraf);
      if (para) el.text.formatParagraph(rg, para);
      if (op.inline) el.text.formatText(rg, op.inline);
      return { ok: true };
    }
    case "hapus": {
      page.elements.delete(pilih(page, op.target));
      return { ok: true };
    }
    case "urutan": {
      const el = pilih(page, op.target);
      pindahZ(page, el, op.z);
      return { i: String(indeksDari(page, el)) };
    }
    case "grup": {
      batch.sidik = batch.dibuat.map((el) => (el ? sidikDari(el) : undefined));
      const g = catatDibuat(
        await helpers.group({
          elements: op.targets.map((t: Any) => pilih(page, t)),
        }),
      );
      batch.sidik[batch.op] = sidikDari(g);
      return { i: String(indeksDari(page, g)) };
    }
    case "pisah_grup": {
      batch.sidik = batch.dibuat.map((el) => (el ? sidikDari(el) : undefined));
      const hasil = await helpers.ungroup({ element: pilih(page, op.target) });
      return { jumlah: hasil.length };
    }
    case "latar": {
      if (!page.background)
        throw new Error("halaman ini tidak punya latar yang bisa diubah");
      await terapkanIsi(
        page.background,
        op.isi ?? (op.warna ? { warna: op.warna } : { gambar: op.gambar }),
      );
      return { ok: true };
    }
    case "cari_ganti": {
      let jumlah = 0;
      const jelajah = (daftar: Any[]) =>
        daftar.forEach((e: Any) => {
          if (e.type === "group") return jelajah(e.contents.toArray());
          if (e.type !== "text") return;
          let plain: string = e.text.readPlaintext();
          let i = plain.indexOf(op.cari);
          if (i >= 0 && op.pas) antrianPas.push(ukurAwal(e, page));
          while (i >= 0) {
            e.text.replaceText({ index: i, length: op.cari.length }, op.ganti);
            jumlah++;
            plain = e.text.readPlaintext();
            i = plain.indexOf(op.cari, i + op.ganti.length);
          }
        });
      jelajah(page.elements.toArray());
      return { jumlah };
    }
    default:
      throw new Error(`op tidak dikenal: ${op.op}`);
  }
}

// width/height elemen readonly di Design Editing API: ubah ukuran = buat ulang di lapisan yang sama.
async function ubahUkuran(page: Any, helpers: Any, el: Any, s: Any) {
  const b = helpers.elementStateBuilder;
  const w = s.width ?? el.width;
  const h = s.height ?? el.height;
  const dasar = {
    top: s.top ?? el.top,
    left: s.left ?? el.left,
    rotation: el.rotation,
    transparency: el.transparency,
  };
  const salinIsi = (fill: Any) => {
    const m = fill?.mediaContainer?.ref;
    const c = fill?.colorContainer?.ref;
    if (m)
      return {
        mediaContainer:
          m.type === "image"
            ? {
                type: "image",
                imageRef: m.imageRef,
                flipX: m.flipX,
                flipY: m.flipY,
              }
            : {
                type: "video",
                videoRef: m.videoRef,
                flipX: m.flipX,
                flipY: m.flipY,
              },
      };
    if (c && c.type === "solid")
      return { colorContainer: { type: "solid", color: c.color } };
    return undefined;
  };
  const salinGaris = (st: Any) =>
    st && st.colorContainer?.ref?.type === "solid"
      ? {
          weight: st.weight,
          colorContainer: { type: "solid", color: st.colorContainer.ref.color },
        }
      : undefined;
  let state: Any;
  if (el.type === "rect")
    state = b.createRectElement({
      ...dasar,
      width: w,
      height: h,
      fill: salinIsi(el.fill),
      stroke: salinGaris(el.stroke),
    });
  else if (el.type === "text")
    state = b.createTextElement({
      ...dasar,
      width: w,
      text: { regions: el.text.readTextRegions() },
    });
  else if (el.type === "shape")
    state = b.createShapeElement({
      ...dasar,
      width: w,
      height: h,
      viewBox: el.viewBox,
      paths: el.paths.toArray().map((p: Any) => ({
        d: p.d,
        fill: salinIsi(p.fill) ?? {
          colorContainer: { type: "solid", color: "#000000" },
        },
        stroke: salinGaris(p.stroke),
      })),
    });
  else if (el.type === "embed")
    state = b.createEmbedElement({
      ...dasar,
      width: w,
      height: h,
      url: el.url,
    });
  else
    throw new Error(
      `ubah ukuran belum didukung untuk ${el.type}; pakai canva_ui`,
    );
  const baru = page.elements.insertAfter(el, state);
  page.elements.delete(el);
  batch.dibuat = batch.dibuat.map((x) => (x === el ? baru : x));
  return { i: String(indeksDari(page, baru)), dibuatUlang: true };
}

// ---------------------------------------------------------------- sesi
// halaman: "aktif" (default) | nomor 1-based | [nomor,...] | "semua"
async function denganHalaman(
  halaman: Any,
  kerja: (page: Any, helpers: Any, nomor: number | undefined) => Promise<Any>,
  simpan = true,
) {
  const hasil: Any[] = [];
  if (halaman == null || halaman === "aktif") {
    await bukaSesi({ type: "current_page" }, async (s: Any) => {
      hasil.push(await kerja(s.page, s.helpers, undefined));
      if (simpan) await s.sync();
    });
    return hasil[0];
  }
  await bukaSesi({ type: "all_pages" }, async (s: Any) => {
    const refs = s.pageRefs.toArray();
    const nomor: number[] =
      halaman === "semua"
        ? refs.map((_: Any, i: number) => i + 1)
        : ([] as number[]).concat(halaman);
    for (const n of nomor) {
      const ref = refs[n - 1];
      if (!ref)
        throw new Error(`Halaman ${n} tidak ada (jumlah ${refs.length})`);
      await s.helpers.openPage(ref, async (r: Any) => {
        hasil.push(await kerja(r.page, r.helpers, n));
      });
    }
    if (simpan) await s.sync();
  });
  return halaman === "semua" || Array.isArray(halaman) ? hasil : hasil[0];
}

// Canva menolak hex huruf besar di colorContainer.set ("invalid argument"): normalkan semua warna.
function normalWarna(nilai: Any): Any {
  if (Array.isArray(nilai)) return nilai.map(normalWarna);
  if (!nilai || typeof nilai !== "object") return nilai;
  const out: Any = {};
  for (const [k, v] of Object.entries(nilai)) {
    if (
      (k === "warna" || k === "color") &&
      typeof v === "string" &&
      /^#[0-9a-fA-F]{3,8}$/.test(v)
    ) {
      const h = v.slice(1).toLowerCase();
      out[k] =
        "#" +
        (h.length === 3
          ? h
              .split("")
              .map((c) => c + c)
              .join("")
          : h);
    } else out[k] = normalWarna(v);
  }
  return out;
}

// Sesi openDesign kedaluwarsa dalam 1 menit, jadi unggahan gambar dan pencarian font (lambat)
// dikerjakan SEBELUM sesi dibuka; di dalam sesi keduanya tinggal diambil dari cache.
async function siapkanSumberDaya(nilai: Any): Promise<void> {
  if (Array.isArray(nilai)) {
    for (const v of nilai) await siapkanSumberDaya(v);
    return;
  }
  if (!nilai || typeof nilai !== "object") return;
  for (const [kunci, v] of Object.entries(nilai)) {
    if (kunci === "gambar" && v) await unggahGambar(v);
    else if (kunci === "font" && typeof v === "string") await cariFont(v);
    else if (typeof v === "object") await siapkanSumberDaya(v);
  }
}

const PENUTUP_SESI = ["grup", "pisah_grup"];

// ubah objek elemen di antrianPas jadi jalur + id halaman (objek tidak berlaku lintas sesi)
function tandaiPas(page: Any) {
  for (const d of antrianPas) {
    if (d.el && !d.pageId) {
      d.jalur = jalurDari(page, d.el);
      d.pageId = page.id;
      delete d.el;
    }
  }
}
async function selesaikanPas(semua: Any[]) {
  const daftar = antrianPas
    .splice(0)
    .filter((d) => d.pageId && d.jalur !== undefined);
  if (!daftar.length || !semua[0]) return;
  // Lebar huruf yang benar-benar tergambar hanya bisa diukur di editor (kotak teks bisa lebih
  // lebar dari pilnya), jadi pengukuran dan pengecilan dikerjakan server lewat DOM.
  const ids = [...(await design.getDesignMetadata()).pageMetadata].map(
    (m: Any) => m.id,
  );
  semua[0].pas_perlu = daftar
    .map((d) => ({
      nomor: ids.indexOf(d.pageId) + 1,
      jalur: d.jalur,
      batas: d.wadahW ? d.wadahW * 0.88 : d.batasW,
      align: d.align,
      top: d.top,
      h: d.h,
      fs: d.fs,
      wadahL: d.wadahL,
      wadahW: d.wadahW,
    }))
    .filter((d) => d.nomor > 0);
}

// Banyak halaman, op berbeda per halaman, satu sesi dan satu sync (mis. isi massal kartu).
async function jalankanBanyak(perintah: {
  per_halaman: Record<string, Any[]>;
  baca?: boolean;
}) {
  const peta = Object.fromEntries(
    Object.entries(perintah.per_halaman).map(([k, v]) => [k, normalWarna(v)]),
  );
  const nomor = Object.keys(peta)
    .map(Number)
    .sort((a, b) => a - b);
  const semuaOp = Object.values(peta).flat();
  if (semuaOp.some((o: Any) => PENUTUP_SESI.includes(o.op))) {
    const out = [];
    for (const n of nomor)
      out.push(
        await jalankan({
          halaman: n,
          ops: peta[String(n)],
          baca: perintah.baca,
        }),
      );
    return out;
  }
  const ringkas = `per_halaman ${nomor.length} halaman`;
  try {
    await siapkanSumberDaya(semuaOp);
    const hasil: Any[] = [];
    await denganHalaman(nomor, async (page: Any, helpers: Any, n: Any) => {
      batch.dibuat = [];
      const rekap: Any = { nomor: n, hasil: [] };
      for (const [i, op] of (peta[String(n)] || []).entries()) {
        batch.op = i;
        try {
          rekap.hasil.push(await jalankanOp(op, page, helpers));
        } catch (e) {
          throw new Error(
            `halaman ${n} op #${i} (${op.op}): ${(e as Error).message}`,
          );
        }
      }
      tandaiPas(page);
      if (perintah.baca) rekap.halaman = serialisasiHalaman(page, n);
      hasil.push(rekap);
    });
    await selesaikanPas(hasil);
    const ganti = peringatanFont(semuaOp);
    if (ganti.length && hasil[0]) hasil[0].peringatan = ganti;
    catat(ringkas, true);
    return hasil;
  } catch (e) {
    antrianPas.splice(0);
    catat(`${ringkas}: ${(e as Error).message}`, false);
    throw e;
  }
}

async function jalankan(perintah: {
  halaman?: Any;
  ops: Any[];
  baca?: boolean;
}) {
  perintah = { ...perintah, ops: normalWarna(perintah.ops) };
  const ringkas = perintah.ops.map((o) => o.op).join(", ");
  try {
    await siapkanSumberDaya(perintah.ops);
    // Canva: menggrup teks yang dibuat di sesi yang sama, atau mengubah apa pun sesudah
    // group/ungroup di sesi yang sama, membuat sync gagal (internal_error). Maka grup/pisah_grup
    // dijalankan SENDIRIAN di sesinya; op sebelum dan sesudahnya di sesi terpisah.
    const segmen: [number, Any][][] = [];
    perintah.ops.forEach((op, i) => {
      const akhir = segmen[segmen.length - 1];
      const sendiri = PENUTUP_SESI.includes(op.op);
      if (!akhir || sendiri || PENUTUP_SESI.includes(akhir[0]?.[1].op))
        segmen.push([[i, op]]);
      else akhir.push([i, op]);
    });
    const jejak = new Map<string, Any[]>(); // per halaman: jalur elemen hasil op, dibawa lintas sesi
    const kumpulan = new Map<string, Any>();
    // "Halaman aktif" Canva = halaman yang sedang terlihat, bisa berubah di antara sesi.
    // Kunci ke halaman yang dipakai segmen pertama: catat ID-nya, lalu buka lewat nomor.
    let sasaran = perintah.halaman;
    let idAktif: string | undefined;
    for (const [si, seg] of segmen.entries()) {
      const terakhir = si === segmen.length - 1;
      if (si > 0 && idAktif && (sasaran == null || sasaran === "aktif")) {
        const meta = await design.getDesignMetadata();
        const n = [...meta.pageMetadata].findIndex(
          (m: Any) => m.id === idAktif,
        );
        if (n >= 0) sasaran = n + 1;
      }
      let jumlahAwal: number | undefined;
      let panjangRekap = 0;
      const kerjaSegmen = async (page: Any, helpers: Any, nomor: Any) => {
        if (si === 0) idAktif = page.id;
        jumlahAwal = page.elements.toArray().length;
        if (page.type !== "absolute")
          throw new Error(
            `Halaman ${nomor ?? "aktif"} tidak didukung Design Editing API (mis. Docs)`,
          );
        const kunci = String(page.id ?? nomor ?? "aktif");
        batch.dibuat = (jejak.get(kunci) || []).map((j) => pulihkan(page, j));
        batch.sidik = undefined;
        const rekap = kumpulan.get(kunci) || { nomor, hasil: [] as Any[] };
        panjangRekap = rekap.hasil.length;
        for (const [i, op] of seg) {
          batch.op = i;
          try {
            rekap.hasil.push(await jalankanOp(op, page, helpers));
          } catch (e) {
            throw new Error(`op #${i} (${op.op}): ${(e as Error).message}`);
          }
        }
        jejak.set(
          kunci,
          batch.dibuat.map((el, n) =>
            el
              ? {
                  jalur: jalurDari(page, el),
                  sidik: batch.sidik?.[n] ?? sidikDari(el),
                }
              : undefined,
          ),
        );
        tandaiPas(page);
        if (terakhir && perintah.baca)
          rekap.halaman = serialisasiHalaman(page, nomor);
        kumpulan.set(kunci, rekap);
      };
      try {
        await denganHalaman(sasaran, kerjaSegmen);
      } catch (e) {
        // Grup/pisah grup pertama setelah editor dimuat sering TERSIMPAN tetapi tetap dilaporkan
        // internal_error. Periksa halamannya: bila hasilnya memang terbentuk, anggap berhasil.
        if (
          /internal_error/.test((e as Error).message) &&
          jumlahAwal !== undefined &&
          seg.length === 1 &&
          PENUTUP_SESI.includes(seg[0]?.[1].op) &&
          !Array.isArray(sasaran) &&
          sasaran !== "semua"
        ) {
          const [opI, op] = seg[0] as [number, Any];
          await tidur(800);
          const awal = jumlahAwal;
          const info: Any = await denganHalaman(
            sasaran,
            async (page: Any) => {
              const kunci = String(page.id);
              const arr = page.elements.toArray();
              if (op.op === "pisah_grup")
                return arr.length > awal ? { kunci, n: arr.length } : null;
              if (arr.length !== awal - (op.targets.length - 1)) return null;
              // kotak gabungan elemen sasaran (dari sidik sebelum grup) harus sama dengan kotak grup baru
              const sid = (op.targets as Any[]).map((t) =>
                typeof t === "string" && t.startsWith("@")
                  ? jejak.get(kunci)?.[Number(t.slice(1))]?.sidik
                  : undefined,
              );
              const ada = sid.every(Boolean);
              const kiri = ada ? Math.min(...sid.map((x) => x.left)) : 0;
              const atas = ada ? Math.min(...sid.map((x) => x.top)) : 0;
              const cocok = (g: Any) =>
                !ada ||
                (Math.abs(g.left - kiri) <= 2 && Math.abs(g.top - atas) <= 2);
              const i = arr
                .map((x: Any, k: number) =>
                  x.type === "group" && cocok(x) ? k : -1,
                )
                .filter((k: number) => k >= 0)
                .pop();
              return i === undefined
                ? null
                : { kunci, i: String(i), sidik: sidikDari(arr[i]) };
            },
            false,
          );
          if (info) {
            const j = jejak.get(info.kunci) || [];
            if (op.op === "grup") j[opI] = { jalur: info.i, sidik: info.sidik };
            jejak.set(info.kunci, j);
            const rekap = kumpulan.get(info.kunci) || {
              nomor: typeof sasaran === "number" ? sasaran : undefined,
              hasil: [] as Any[],
            };
            rekap.hasil.length = Math.min(rekap.hasil.length, panjangRekap);
            rekap.hasil.push(
              op.op === "grup" ? { i: info.i } : { jumlah: info.n - awal + 1 },
            );
            kumpulan.set(info.kunci, rekap);
            antrianPas.splice(0);
            continue;
          }
        }
        // Canva kadang menolak sync dengan internal_error (sering tepat setelah editor dimuat).
        // Ulangi hanya bila jumlah elemen halaman tidak berubah, tanda tidak ada yang tersimpan.
        if (
          !/internal_error/.test((e as Error).message) ||
          jumlahAwal === undefined ||
          Array.isArray(sasaran) ||
          sasaran === "semua"
        )
          throw e;
        let galat: unknown = e;
        for (const jeda of [1500, 3000, 6000]) {
          await tidur(jeda);
          const sekarang = await denganHalaman(
            sasaran,
            async (page: Any) => page.elements.toArray().length,
            false,
          );
          if (sekarang !== jumlahAwal) throw galat;
          for (const r of kumpulan.values())
            r.hasil.length = Math.min(r.hasil.length, panjangRekap);
          antrianPas.splice(0);
          try {
            await denganHalaman(sasaran, kerjaSegmen);
            galat = null;
            break;
          } catch (e2) {
            if (!/internal_error/.test((e2 as Error).message)) throw e2;
            galat = e2;
          }
        }
        if (galat) throw galat;
      }
    }
    const semua = [...kumpulan.values()];
    await selesaikanPas(semua);
    const ganti = peringatanFont(perintah.ops);
    if (ganti.length && semua[0]) semua[0].peringatan = ganti;
    catat(ringkas, true);
    return perintah.halaman === "semua" || Array.isArray(perintah.halaman)
      ? semua
      : semua[0];
  } catch (e) {
    antrianPas.splice(0);
    catat(`${ringkas}: ${(e as Error).message}`, false);
    throw e;
  }
}

const baca = (halaman?: Any) =>
  denganHalaman(
    halaman,
    async (page, _h, nomor) => serialisasiHalaman(page, nomor),
    false,
  );

async function daftarHalaman() {
  const out: Any = {};
  await bukaSesi({ type: "all_pages" }, async (s: Any) => {
    out.halaman = s.pageRefs.toArray().map((r: Any, i: number) => ({
      nomor: i + 1,
      type: r.type,
      locked: r.locked,
    }));
  });
  try {
    out.aktif = await design.getCurrentPageContext();
  } catch {
    /* opsional */
  }
  try {
    out.desain = await design.getDesignMetadata();
  } catch {
    /* opsional */
  }
  return out;
}

// Seleksi: daftarkan sekali, simpan kejadian terakhir per scope
const seleksiTerakhir: Any = {};
for (const scope of ["plaintext", "image", "video"]) {
  try {
    design.selection.registerOnChange({
      scope,
      onChange: async (ev: Any) => {
        const isi: Any = { count: ev.count, t: Date.now() };
        try {
          if (ev.count)
            isi.isi = (await ev.read()).contents.map((c: Any) => ({ ...c }));
        } catch (e) {
          isi.galat = String(e);
        }
        seleksiTerakhir[scope] = isi;
      },
    } as Any);
  } catch {
    /* scope tidak didukung */
  }
}

async function tambahHalaman(opt: Any = {}) {
  opt = normalWarna(opt);
  const res = await design.addPage({
    title: opt.judul,
    dimensions: opt.dimensi,
    background: opt.latar
      ? opt.latar.warna
        ? { color: opt.latar.warna }
        : {
            asset: { type: "image", ref: await unggahGambar(opt.latar.gambar) },
          }
      : undefined,
  } as Any);
  catat("tambah_halaman", true);
  // nomor halaman baru (1-based), supaya pemanggil bisa menargetkannya secara pasti
  try {
    const meta = await design.getDesignMetadata();
    const n = [...meta.pageMetadata].findIndex(
      (m: Any) => m.id === (res as Any)?.id,
    );
    return { ...(res as Any), nomor: n >= 0 ? n + 1 : undefined };
  } catch {
    return res;
  }
}

// addElementAtPoint: { type: "table" | "image" | "video" | "text" | "shape" | "embed", ... }
async function tambahDiTitik(el: Any) {
  el = normalWarna(el);
  if ((el.type === "image" || el.type === "video") && el.sumber) {
    el = { ...el, ref: await unggahGambar(el.sumber) };
    delete el.sumber;
  }
  // Canva menolak penempatan tanpa kotak lengkap: tabel tanpa height diberi tinggi perkiraan per baris.
  if (el.type === "table" && el.height === undefined && el.width !== undefined)
    el = { ...el, height: (el.rows?.length || 1) * 48 };
  await design.addElementAtPoint(el);
  catat(`tambah_di_titik ${el.type}`, true);
  return { ok: true };
}

async function latarHalamanAktif(opt: Any) {
  opt = normalWarna(opt);
  if (opt.warna)
    await design.setCurrentPageBackground({ color: opt.warna } as Any);
  else
    await design.setCurrentPageBackground({
      asset: { type: "image", ref: await unggahGambar(opt.gambar) },
    } as Any);
  catat("latar_halaman_aktif", true);
  return { ok: true };
}

declare global {
  interface Window {
    __canvaLokal?: Record<string, unknown>;
  }
}

window.__canvaLokal = {
  versi: VERSI,
  siapSejak: Date.now(),
  sdk: { design, asset, platform, user },
  jalankan,
  jalankanBanyak,
  jumlahHalaman: async () =>
    [...(await design.getDesignMetadata()).pageMetadata].length,
  baca,
  daftarHalaman,
  tambahHalaman,
  tambahDiTitik,
  latarHalamanAktif,
  unggahGambar,
  cariFont,
  seleksi: () => seleksiTerakhir,
  log: () => log,
  dengarkan: (f: () => void) => {
    pendengar.add(f);
    return () => pendengar.delete(f);
  },
};
