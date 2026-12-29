import type { SimResult, ThrowInput, ThrowPreview } from '@aguro/shared';

/** Contrato React <-> Phaser. React no toca objetos de Phaser; Phaser no conoce React. */
export interface ArenaTextures { slammer: string | null; tower: string | null; back: string }
/**
 * Qué mostrar. `place` = paso 1 (arrastrar el tazo para ubicarlo), `aim` = paso 2 (arrastrar hasta el punto a golpear y soltar para lanzar).
 * `idle` = turno del rival o tirada en vuelo: se ve el tazo del tirador y, si hay, su dirección (`angle`) en vivo.
 * `pose.tilt`: 0 = horizontal (de base), 1 = vertical (de canto).
 */
export interface ArenaView { mode: 'idle' | 'place' | 'aim' | 'pending'; pose: { x: number; y: number; tilt: number }; angle: number | null }
export interface TowerItem { url: string | null; rarity: string | null }
export interface ArenaApi {
  /** Los 5 tazos de la torre que se golpea (null = genérico). */
  setTower(items: TowerItem[]): void;
  setView(v: ArenaView): void;
  /** Imagen del tazo del tirador de turno (null = tazo procedural). */
  setSlammer(url: string | null, rarity?: string | null): void;
  resetBoard(): void;
  playResult(sim: SimResult, startedAt?: number, onCount?: (count: number) => void, provisional?: boolean): Promise<void>;
  setMuted(m: boolean): void;
}
export interface ArenaCallbacks {
  onPlace?(x: number, y: number): void;        // arrastró el tazo (normalizado -1..1 dentro de la zona de lanzamiento)
  onAim?(angle: number | null): void;          // mientras arrastra (null al terminar), para la previsualización del rival
  onThrow?(input: ThrowInput): boolean; // soltó con tirón suficiente
  onReady?(api: ArenaApi): void;
}
export type { ThrowPreview };
