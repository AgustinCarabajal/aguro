/** Todas las constantes de balance viven aquí. Configurables vía env en el server. */
export const CFG = {
  pack: { size: 5, refillMs: 10 * 60_000, welcome: 3, capByTier: { free: 10, pass: 15, pass_plus: 20 } as Record<string, number> },
  bet: { minCasualCompleted: 10, dailyLimit: 10, maxAdSlotsPerDay: 5, confirmWindowMs: 30_000, offerTtlMs: 30 * 60_000 },
  rematch: { perWindow: 1, cooldownHours: 12 /* configurable 12..24 */ },
  match: { winScore: 15, fullTowerPoints: 7, tiebreakAt: 14, towerSize: 5 },
  turn: { timeoutMs: 20_000, maxConsecutiveTimeouts: 2, reconnectGraceMs: 30_000, validForfeitMinThrows: 4 },
  ads: { intentTtlMs: 10 * 60_000, maxPerDay: 5 },
} as const;
