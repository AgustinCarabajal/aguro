/**
 * Puebla `tazo_defs` con personajes de "Anime Character Offline Database" (arda-, ODbL 1.0 + DbCL 1.0; datos de MyAnimeList vía Jikan).
 *
 *   npm -w @aguro/tools run import:characters -- [--file ruta.json] [--min-favorites 1000] [--dry-run] [--keep-samples]
 *
 * - Sin --file descarga `latest/characters.min.json.gz` del repo (≈6 MB).
 * - Rareza por ranking de favoritos entre los personajes elegidos (los más queridos son los más raros).
 * - La imagen queda como URL remota (cdn.myanimelist.net). No se copia ni se redistribuye ningún archivo de imagen.
 * - Idempotente: re-ejecutar actualiza (id = `mal-<mal_id>`). Los `sample-*` se retiran (weight 0) salvo --keep-samples;
 *   no se borran porque hay tazos de usuarios que apuntan a ellos.
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import pg from 'pg';

const arg = (k: string) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? undefined : process.argv[i + 1]; };
const flag = (k: string) => process.argv.includes(`--${k}`);
const MIN_FAV = Number(arg('min-favorites') ?? 1000);
const URL_GZ = 'https://raw.githubusercontent.com/arda-/anime-character-offline-database/prod/latest/characters.min.json.gz';
/** Cuota por rareza sobre los personajes elegidos, ordenados por puntaje (popularidad + protagonismo). */
const SHARE: [string, number][] = [['mythic', 0.02], ['legendary', 0.045], ['epic', 0.09], ['rare', 0.18], ['uncommon', 0.28], ['common', 1]];
/** Títulos que no cuentan para decir quién es el protagonista (películas, specials, OVAs, recopilatorios...). */
const SIDE = /(movie|film|special|picture drama|\bova\b|\boad\b|recap|summary|gekijou|4-koma|music|promo|drama cd|tokubetsu|tower|3d|4d|collab|fan letter|chuugakkou|trailer|episode of|commercial|cm\b|pv\b)/i;
const W_PROT = 0.4, W_MAIN = 0.12;

interface Ch { mal_id: number; url?: string; name: string; name_kanji?: string; nicknames?: string[]; favorites?: number; about?: string; images?: { jpg?: { image_url?: string }; webp?: { image_url?: string } }; animeAppearances?: { anime: { mal_id: number; title: string }; role?: string }[] }

async function load(): Promise<{ data: Ch[] }> {
  const f = arg('file');
  if (f) return JSON.parse(f.endsWith('.gz') ? gunzipSync(readFileSync(f)).toString() : readFileSync(f, 'utf8'));
  const r = await fetch(URL_GZ); if (!r.ok) throw new Error(`descarga falló: ${r.status}`);
  return JSON.parse(gunzipSync(Buffer.from(await r.arrayBuffer())).toString());
}
const text = (t?: string) => (t ?? '').replace(/&(gt|lt|amp|quot|#0?39);/g, (_, e) => ({ gt: '>', lt: '<', amp: '&', quot: '"', '#039': "'", '#39': "'" } as Record<string, string>)[e]!).replace(/\s+/g, ' ').slice(0, 500);
const img = (c: Ch) => c.images?.jpg?.image_url ?? c.images?.webp?.image_url ?? '';
/** Serie principal: entre las apariciones como protagonista, la de menor mal_id (suele ser la obra original y no una secuela u OVA). */
const series = (c: Ch) => { const a = c.animeAppearances ?? [], pool = a.some((x) => x.role === 'Main') ? a.filter((x) => x.role === 'Main') : a; return pool.slice().sort((x, y) => x.anime.mal_id - y.anime.mal_id)[0]?.anime.title ?? 'Desconocido'; };

const { data } = await load();
const seen = new Set<number>(); // el dataset trae mal_id repetidos: se queda el primero (ya ordenado por favoritos)
const uniq = data.slice().sort((a, b) => (b.favorites ?? 0) - (a.favorites ?? 0)).filter((c) => !seen.has(c.mal_id) && seen.add(c.mal_id));
// Protagonista = el personaje "Main" más querido de cada anime (serie principal); "mainN" = en cuántos animes es Main.
const byAnime = new Map<number, Ch[]>(); // ya ordenados por favoritos
for (const c of uniq) for (const a of c.animeAppearances ?? []) if (a.role === 'Main' && !SIDE.test(a.anime.title)) (byAnime.get(a.anime.mal_id) ?? byAnime.set(a.anime.mal_id, []).get(a.anime.mal_id)!).push(c);
const prot = new Set<number>(), mainN = new Map<number, number>();
for (const l of byAnime.values()) { prot.add(l[0].mal_id); for (const c of l) mainN.set(c.mal_id, (mainN.get(c.mal_id) ?? 0) + 1); }
const eligible = uniq.filter((c) => img(c) && !/questionmark/.test(img(c)) && (c.favorites ?? 0) >= MIN_FAV);
const score = new Map(eligible.map((c, i) => [c.mal_id, 1 - i / eligible.length + (prot.has(c.mal_id) ? W_PROT : 0) + W_MAIN * Math.min(1, (mainN.get(c.mal_id) ?? 0) / 3)] as const));
const pick = eligible.slice().sort((a, b) => score.get(b.mal_id)! - score.get(a.mal_id)!);
const rows: { id: string; name: string; series: string; rarity: string; image: string; meta: object }[] = [];
let from = 0;
for (const [rarity, share] of SHARE) {
  const to = rarity === 'common' ? pick.length : Math.min(pick.length, from + Math.max(1, Math.round(pick.length * share)));
  for (const c of pick.slice(from, to)) {
    rows.push({ id: `mal-${c.mal_id}`, name: c.name, series: series(c), rarity, image: img(c), meta: {
      source: 'anime-character-offline-database', malId: c.mal_id, url: c.url, kanji: c.name_kanji || undefined, favorites: c.favorites ?? 0,
      about: text(c.about) || undefined, appearances: (c.animeAppearances ?? []).slice(0, 3).map((x) => x.anime.title),
    } });
  }
  from = to;
}
const count = (r: string) => rows.filter((x) => x.rarity === r).length;
console.log(`personajes en el dataset: ${data.length} · elegidos (≥${MIN_FAV} favoritos): ${rows.length}`);
console.log(SHARE.map(([r]) => `${r}: ${count(r)}`).join(' · '));
console.log('top:', rows.slice(0, 5).map((r) => r.name).join(', '));
if (flag('dry-run')) process.exit(0);

// Igual peso total por serie y rareza: los animes con el doble de personajes no dominan el sobre.
const bySeriesRarity = new Map<string, number>();
for (const r of rows) { const k = `${r.series}\0${r.rarity}`; bySeriesRarity.set(k, (bySeriesRarity.get(k) ?? 0) + 1); }
const weight = (r: (typeof rows)[number]) => Math.max(1, Math.round(1000 / bySeriesRarity.get(`${r.series}\0${r.rarity}`)!));

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const c = await pool.connect();
try {
  await c.query('BEGIN');
  for (let i = 0; i < rows.length; i += 500) {
    const b = rows.slice(i, i + 500);
    await c.query(
      `INSERT INTO tazo_defs(id,name,series,rarity,weight,image_url,meta)
       SELECT id, name, series, rarity::rarity, weight, image, meta::jsonb FROM unnest($1::text[],$2::text[],$3::text[],$4::text[],$5::int[],$6::text[],$7::text[]) AS t(id,name,series,rarity,weight,image,meta)
       ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, series=EXCLUDED.series, rarity=EXCLUDED.rarity, weight=EXCLUDED.weight, image_url=EXCLUDED.image_url, meta=EXCLUDED.meta`,
      [b.map((r) => r.id), b.map((r) => r.name), b.map((r) => r.series), b.map((r) => r.rarity), b.map(weight), b.map((r) => r.image), b.map((r) => JSON.stringify(r.meta))]);
  }
  // Los tazos de muestra que ya tienen usuarios adoptan la imagen y la info de su personaje real (siguen retirados de los sobres).
  const key = (n: string) => n.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean).sort().join(' ');
  const byName = new Map(data.sort((a, b) => (b.favorites ?? 0) - (a.favorites ?? 0)).filter((x) => img(x)).map((x) => [key(x.name), x] as const).reverse());
  const ALIAS: Record<string, string> = { 'son goku': 'gokuu son', 'monkey d. luffy': 'luffy monkey d.', krillin: 'kuririn' };
  for (const d of (await c.query(`SELECT id, name FROM tazo_defs WHERE id LIKE 'sample-%'`)).rows) {
    const ch = byName.get(key(ALIAS[d.name.toLowerCase()] ?? d.name)); if (!ch) { console.log('sin coincidencia para', d.name); continue; }
    await c.query(`UPDATE tazo_defs SET image_url=$2, series=$3, meta=$4::jsonb, rarity=COALESCE((SELECT rarity FROM tazo_defs WHERE id=$5), rarity) WHERE id=$1`, [d.id, img(ch), series(ch), JSON.stringify({ source: 'anime-character-offline-database', malId: ch.mal_id, url: ch.url, kanji: ch.name_kanji || undefined, favorites: ch.favorites ?? 0, about: text(ch.about) || undefined, appearances: (ch.animeAppearances ?? []).slice(0, 3).map((x) => x.anime.title) }), `mal-${ch.mal_id}`]);
    console.log('muestra', d.id, '→', ch.name);
  }
  if (!flag('keep-samples')) console.log('samples retirados:', (await c.query(`UPDATE tazo_defs SET weight=0 WHERE id LIKE 'sample-%' AND weight<>0`)).rowCount);
  await c.query('COMMIT');
  console.log('listo. tazo_defs activos:', (await c.query('SELECT count(*)::int n FROM tazo_defs WHERE weight>0')).rows[0].n);
} catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); await pool.end(); }
