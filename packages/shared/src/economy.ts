import { CFG } from './config.js';

export interface PackWallet { packs: number; anchor: number /* epoch ms */ }

export function packCap(tier: string | null | undefined): number {
  return CFG.pack.capByTier[tier ?? 'free'] ?? CFG.pack.capByTier.free!;
}

/**
 * +1 sobre cada 10 min hasta el tope. Si está en el tope no se acumula "crédito" oculto:
 * el ancla se reinicia a `now`, así que al gastar uno el reloj arranca desde ese momento.
 * Nunca quita sobres si el tope baja (p.ej. expira la suscripción): solo deja de acumular.
 */
export function refill(w: PackWallet, now: number, cap: number, intervalMs: number = CFG.pack.refillMs): PackWallet {
  if (now < w.anchor) return w; // reloj hacia atrás: ignorar
  if (w.packs >= cap) return { packs: w.packs, anchor: now };
  const gained = Math.floor((now - w.anchor) / intervalMs);
  if (gained <= 0) return w;
  const packs = Math.min(cap, w.packs + gained);
  return { packs, anchor: packs >= cap ? now : w.anchor + gained * intervalMs };
}

export function msToNextPack(w: PackWallet, now: number, cap: number, intervalMs: number = CFG.pack.refillMs): number | null {
  if (w.packs >= cap) return null;
  return Math.max(0, w.anchor + intervalMs - now);
}

export const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export type BetBlock = 'needs_casual' | 'daily_limit' | null;
export function betEligibility(o: { casualCompleted: number; usedToday: number; bonusToday: number }): BetBlock {
  if (o.casualCompleted < CFG.bet.minCasualCompleted) return 'needs_casual';
  if (o.usedToday >= CFG.bet.dailyLimit + o.bonusToday) return 'daily_limit';
  return null;
}

export interface PairState { windowDuels: number; cooldownUntil: number | null }
/**
 * Revancha: dentro de una ventana, 1 duelo + `perWindow` revancha. Al agotarse se fija cooldown (12–24h).
 * Pasado el cooldown, la ventana se reinicia.
 */
export function pairCheck(s: PairState, now: number): { allowed: boolean; state: PairState; retryAt?: number } {
  if (s.cooldownUntil && now < s.cooldownUntil) return { allowed: false, state: s, retryAt: s.cooldownUntil };
  if (s.cooldownUntil && now >= s.cooldownUntil) s = { windowDuels: 0, cooldownUntil: null };
  return { allowed: s.windowDuels < 1 + CFG.rematch.perWindow, state: s };
}
export function pairRecord(s: PairState, now: number, cooldownHours: number = CFG.rematch.cooldownHours): PairState {
  const windowDuels = s.windowDuels + 1;
  return windowDuels >= 1 + CFG.rematch.perWindow
    ? { windowDuels, cooldownUntil: now + cooldownHours * 3_600_000 }
    : { windowDuels, cooldownUntil: null };
}
