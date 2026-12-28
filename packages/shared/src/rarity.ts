export const RARITIES = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic'] as const;
export type Rarity = (typeof RARITIES)[number];

/** Pesos de drop por tazo (suman 100). */
export const RARITY_WEIGHTS: Record<Rarity, number> = {
  common: 58, uncommon: 24, rare: 11, epic: 5, legendary: 1.8, mythic: 0.2,
};
export const RARITY_COLORS: Record<Rarity, string> = {
  common: '#9aa0a6', uncommon: '#3ecf6e', rare: '#3b82f6', epic: '#8b5cf6', legendary: '#f5c542', mythic: 'rainbow',
};

export type Rng = () => number; // [0,1)

export function weightedPick<T>(items: readonly T[], weight: (t: T) => number, rng: Rng): T {
  let total = 0;
  for (const i of items) total += weight(i);
  if (!(total > 0)) throw new Error('weightedPick: no weight');
  let r = rng() * total;
  for (const i of items) { r -= weight(i); if (r < 0) return i; }
  return items[items.length - 1]!;
}

export interface TazoDef { id: string; rarity: Rarity; weight: number }

/** Un sobre = N tiradas independientes: primero rareza (pesos por categoría), luego tazo dentro de la rareza. */
export function rollPack<D extends TazoDef>(defs: readonly D[], rng: Rng, size = 5): D[] {
  const byRarity = new Map<Rarity, D[]>();
  for (const d of defs) byRarity.set(d.rarity, [...(byRarity.get(d.rarity) ?? []), d]);
  const available = RARITIES.filter((r) => byRarity.has(r));
  if (!available.length) throw new Error('rollPack: empty catalog');
  return Array.from({ length: size }, () => {
    const r = weightedPick(available, (x) => RARITY_WEIGHTS[x], rng);
    return weightedPick(byRarity.get(r)!, (d) => d.weight, rng);
  });
}

/**
 * Sobre legendario: igual que uno normal, pero GARANTIZA al menos un legendario o mítico. Si la tirada normal no lo trajo,
 * un slot al azar se reemplaza por uno de esas dos rarezas (con sus pesos relativos: 1.8 vs 0.2).
 */
export function rollLegendaryPack<D extends TazoDef>(defs: readonly D[], rng: Rng, size = 5): D[] {
  const out = rollPack(defs, rng, size);
  if (out.some((d) => d.rarity === 'legendary' || d.rarity === 'mythic')) return out;
  const top = defs.filter((d) => d.rarity === 'legendary' || d.rarity === 'mythic');
  if (!top.length) throw new Error('rollLegendaryPack: el catálogo no tiene legendarios ni míticos');
  const r = weightedPick((['legendary', 'mythic'] as const).filter((x) => top.some((d) => d.rarity === x)), (x) => RARITY_WEIGHTS[x], rng);
  out[Math.min(size - 1, Math.floor(rng() * size))] = weightedPick(top.filter((d) => d.rarity === r), (d) => d.weight, rng);
  return out;
}
