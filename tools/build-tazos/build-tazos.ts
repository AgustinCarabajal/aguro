/**
 * Pipeline OFFLINE de tazos. Nunca corre en el browser ni hace hotlinking.
 *
 *   npm run build:tazos                       # manifest local (tools/build-tazos/manifest/sample.json)
 *   SOURCE=anilist PAGES=4 npm run build:tazos  # personajes populares de AniList (GraphQL, con rate-limit + retry)
 *
 * Salida (apps/web/public/tazos/): <id>.png (arte circular 512), <id>.<rarity>.png (con borde de rareza),
 * back.png (dorso), catalog.json y apps/server/db/seed.sql. Sin imagen (o si falla la descarga) se genera un
 * fallback DETERMINISTA (color por hash del id + iniciales), así el build nunca queda a medias.
 * Los marcos de tienda (`tazo_frame`) NO se hornean aquí: son overlays que la UI dibuja por fuera del borde de rareza.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = join(ROOT, 'apps/web/public/tazos');
const CACHE = join(ROOT, '.cache/tazos');
const SIZE = 512, BORDER = 28;
const COLORS: Record<string, string[]> = {
  common: ['#9aa0a6'], uncommon: ['#3ecf6e'], rare: ['#3b82f6'], epic: ['#8b5cf6'], legendary: ['#f5c542', '#ffefb0', '#c8921b'],
  mythic: ['#ff3d6e', '#ffb13d', '#f4ff3d', '#3dff8a', '#3dc6ff', '#8b5cf6', '#ff3dd1'], // estático; la UI anima el arcoíris
};
// Distribución por percentil de popularidad al usar AniList (más popular = más raro).
const TIERS: [string, number][] = [['mythic', 0.01], ['legendary', 0.05], ['epic', 0.15], ['rare', 0.35], ['uncommon', 0.6], ['common', 1]];

interface Entry { id: string; name: string; series: string; rarity: string; weight: number; imageUrl?: string; file?: string }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function withRetry<T>(fn: () => Promise<T>, tries = 5): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e: any) {
      if (i + 1 >= tries) throw e;
      await sleep(Math.min(30_000, (e.retryAfter ?? 2 ** i) * 1000)); // respeta Retry-After
    }
  }
}
async function http(url: string, init?: RequestInit) {
  const r = await fetch(url, init);
  if (r.status === 429 || r.status >= 500) throw Object.assign(new Error(`HTTP ${r.status}`), { retryAfter: Number(r.headers.get('retry-after') ?? 0) || undefined });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
  return r;
}

async function fromAniList(pages: number): Promise<Entry[]> {
  const q = `query($p:Int){Page(page:$p,perPage:50){characters(sort:FAVOURITES_DESC){id name{full} image{large} media(perPage:1){nodes{title{romaji}}}}}}`;
  const all: Entry[] = [];
  for (let p = 1; p <= pages; p++) {
    const r = await withRetry(() => http('https://graphql.anilist.co', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: q, variables: { p } }) }));
    const j: any = await r.json();
    for (const c of j.data.Page.characters) all.push({ id: `al-${c.id}`, name: c.name.full, series: c.media.nodes[0]?.title.romaji ?? '—', rarity: '', weight: 1, imageUrl: c.image.large });
    await sleep(700); // ~85 req/min < límite de 90/min
  }
  return all.map((e, i) => ({ ...e, rarity: TIERS.find(([, cut]) => i / all.length < cut)![0] }));
}

async function loadImage(e: Entry): Promise<Buffer | null> {
  const local = e.file ? join(ROOT, e.file) : null;
  if (local && existsSync(local)) return readFileSync(local);
  if (!e.imageUrl) return null;
  mkdirSync(CACHE, { recursive: true });
  const cached = join(CACHE, createHash('sha1').update(e.imageUrl).digest('hex'));
  if (existsSync(cached)) return readFileSync(cached);
  try {
    const buf = Buffer.from(await (await withRetry(() => http(e.imageUrl!))).arrayBuffer());
    writeFileSync(cached, buf); return buf;
  } catch (err) { console.warn(`  ! ${e.id}: descarga falló (${(err as Error).message}); fallback`); return null; }
}

function fallbackSvg(e: Entry) {
  const h = parseInt(createHash('md5').update(e.id).digest('hex').slice(0, 6), 16) % 360;
  const ini = e.name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('');
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}"><defs><radialGradient id="g" cx="35%" cy="30%" r="80%"><stop offset="0" stop-color="hsl(${h} 80% 62%)"/><stop offset="1" stop-color="hsl(${(h + 50) % 360} 70% 28%)"/></radialGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><text x="50%" y="56%" font-family="Arial Black,Arial" font-size="190" fill="white" fill-opacity=".92" text-anchor="middle">${ini}</text></svg>`);
}

const circleMask = (d: number) => Buffer.from(`<svg width="${d}" height="${d}"><circle cx="${d / 2}" cy="${d / 2}" r="${d / 2}" fill="#fff"/></svg>`);
const ringSvg = (rarity: string) => {
  const cs = COLORS[rarity]!, stops = cs.length > 1 ? cs : [cs[0]!, cs[0]!];
  const g = stops.map((c, i) => `<stop offset="${(i / (stops.length - 1)) * 100}%" stop-color="${c}"/>`).join('');
  const r = SIZE / 2;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}"><defs><linearGradient id="r" x1="0" y1="0" x2="1" y2="1">${g}</linearGradient></defs>
    <circle cx="${r}" cy="${r}" r="${r - BORDER / 2}" fill="none" stroke="url(#r)" stroke-width="${BORDER}"/>
    <circle cx="${r}" cy="${r}" r="${r - BORDER - 2}" fill="none" stroke="#0007" stroke-width="4"/></svg>`);
};

async function circular(src: Buffer | null, e: Entry) {
  const art = await sharp(src ?? fallbackSvg(e)).resize(SIZE, SIZE, { fit: 'cover', position: 'attention' }).ensureAlpha().composite([{ input: circleMask(SIZE), blend: 'dest-in' }]).png().toBuffer();
  return art;
}

async function main() {
  const source = process.env.SOURCE ?? 'manifest';
  const entries: Entry[] = process.env.BACK_ONLY === '1' ? [] : source === 'anilist'
    ? await fromAniList(Number(process.env.PAGES ?? 2))
    : JSON.parse(readFileSync(process.env.MANIFEST ?? join(ROOT, 'tools/build-tazos/manifest/sample.json'), 'utf8')).tazos;
  mkdirSync(OUT, { recursive: true });
  const catalog = [];
  for (const e of entries) {
    if (!COLORS[e.rarity]) throw new Error(`rareza inválida en ${e.id}: ${e.rarity}`);
    const art = await circular(await loadImage(e), e);
    writeFileSync(join(OUT, `${e.id}.png`), art);
    await sharp(art).composite([{ input: ringSvg(e.rarity) }]).png().toFile(join(OUT, `${e.id}.${e.rarity}.png`));
    catalog.push({ id: e.id, name: e.name, series: e.series, rarity: e.rarity, weight: e.weight, image: `/tazos/${e.id}.png`, imageRarity: `/tazos/${e.id}.${e.rarity}.png` });
    console.log(`✓ ${e.id} (${e.rarity})`);
  }
  // Reverso metálico Aguro: moneda plateada con bisel, brillo radial y marca central.
  const back = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 512 512">
    <defs>
      <radialGradient id="face" cx="34%" cy="23%" r="82%"><stop offset="0" stop-color="#fff"/><stop offset=".22" stop-color="#eeeaf4"/><stop offset=".55" stop-color="#aaa5b4"/><stop offset=".78" stop-color="#e4e0ea"/><stop offset="1" stop-color="#777181"/></radialGradient>
      <linearGradient id="rim" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fff"/><stop offset=".18" stop-color="#8a8494"/><stop offset=".34" stop-color="#f8f5ff"/><stop offset=".52" stop-color="#827c8a"/><stop offset=".72" stop-color="#eeeaf5"/><stop offset="1" stop-color="#716a7b"/></linearGradient>
      <linearGradient id="pink" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#ffb7e8"/><stop offset=".5" stop-color="#dc69ba"/><stop offset="1" stop-color="#a53e92"/></linearGradient>
      <filter id="shadow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur in="SourceAlpha" stdDeviation="4"/><feOffset dy="4"/><feComponentTransfer><feFuncA type="linear" slope=".4"/></feComponentTransfer><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>
    </defs>
    <circle cx="256" cy="256" r="250" fill="#211a30"/>
    <circle cx="256" cy="256" r="244" fill="url(#rim)" stroke="#fff" stroke-opacity=".9" stroke-width="3"/>
    <circle cx="256" cy="256" r="228" fill="url(#face)" stroke="#696373" stroke-width="5"/>
    <circle cx="256" cy="256" r="210" fill="none" stroke="#fff" stroke-opacity=".82" stroke-width="3"/>
    <circle cx="256" cy="256" r="194" fill="none" stroke="#777181" stroke-opacity=".58" stroke-width="2"/>
    <circle cx="256" cy="256" r="178" fill="none" stroke="#fff" stroke-opacity=".42" stroke-width="2"/>
    <path d="M93 180 Q256 66 419 180 M88 326 Q256 444 424 326" fill="none" stroke="#fff" stroke-opacity=".24" stroke-width="5"/>
    <path d="M115 286 C168 350 337 360 402 268" fill="none" stroke="url(#pink)" stroke-width="18" stroke-linecap="round"/>
    <path d="M122 299 C190 348 338 342 393 281" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="3" stroke-linecap="round"/>
    <text x="256" y="276" text-anchor="middle" font-family="Arial Black,Arial,sans-serif" font-size="78" font-weight="900" letter-spacing="-5" fill="#faf9fc" stroke="#777181" stroke-width="2" paint-order="stroke" filter="url(#shadow)">aguro</text>
    <path d="M391 175 L400 193 L420 197 L405 211 L408 231 L391 221 L374 231 L377 211 L362 197 L382 193 Z" fill="#ffd65a" stroke="#a47722" stroke-width="3"/>
    <circle cx="256" cy="256" r="226" fill="none" stroke="#fff" stroke-opacity=".22" stroke-width="8"/>
  </svg>`;
  if (process.env.BACK_ONLY === '1') {
    writeFileSync(join(OUT, 'back-aguro.svg'), back);
    console.log(`Dorso Aguro -> ${join(OUT, 'back-aguro.svg')}`);
    return;
  }
  await sharp(Buffer.from(back)).png().toFile(join(OUT, 'back.png'));
  writeFileSync(join(OUT, 'catalog.json'), JSON.stringify(catalog, null, 2));
  const q = (s: string) => s.replace(/'/g, "''");
  writeFileSync(join(ROOT, 'apps/server/db/seed.sql'),
    `-- generado por tools/build-tazos (no editar)\nINSERT INTO tazo_defs(id,name,series,rarity,weight,image_url) VALUES\n` +
    catalog.map((c) => `('${q(c.id)}','${q(c.name)}','${q(c.series)}','${c.rarity}',${c.weight},'${c.image}')`).join(',\n') +
    `\nON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, series=EXCLUDED.series, rarity=EXCLUDED.rarity, weight=EXCLUDED.weight, image_url=EXCLUDED.image_url;\n`);
  console.log(`\n${catalog.length} tazos -> ${OUT}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
