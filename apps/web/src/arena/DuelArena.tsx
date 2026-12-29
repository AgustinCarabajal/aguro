import { VIEW } from './projection';
import { useEffect, useRef, type ReactNode } from 'react';
import type Phaser from 'phaser';
import type { DuelFlight, SimResult, ThrowInput } from '@aguro/shared';
import type { ArenaApi, ArenaTextures, ArenaView, TowerItem } from './bridge';

export interface DuelArenaProps {
  view: ArenaView;
  overlay?: ReactNode;
  /** Imagen del tazo del tirador de turno (el mío o el del rival). */
  slammerUrl: string | null;
  slammerRarity?: string | null;
  tower?: TowerItem[];
  /** Cada resultado nuevo (por `seq`) se reproduce una sola vez. */
  flight?: DuelFlight | null;
  result: { seq: number; sim: SimResult; startedAt?: number } | null;
  textures: Omit<ArenaTextures, 'slammer'>;
  muted?: boolean;
  celebration?: { count: number; label: string } | null;
  onPlace?(x: number, y: number): void;
  onAim?(angle: number | null): void;
  onThrow?(input: ThrowInput): boolean;
  onCount?(seq: number, count: number): void;
  onPlaybackEnd?(seq: number): void;
}

/**
 * Único punto donde React toca a Phaser. El motor se importa dinámicamente (chunk aparte) y se destruye
 * al desmontar. Las props llegan a la escena por la `ArenaApi`; la escena habla con React solo por callbacks.
 */
export default function DuelArena(p: DuelArenaProps) {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<ArenaApi | null>(null);
  const latest = useRef(p); latest.current = p;
  const played = useRef(-1), previewed = useRef(-1), previewLength = useRef(0);

  useEffect(() => {
    let game: Phaser.Game | undefined, dead = false;
    (async () => {
      const [{ default: PhaserLib }, { ArenaScene }, { VIEW }] = await Promise.all([import('phaser'), import('./ArenaScene'), import('./projection')]);
      if (dead || !host.current) return;
      const scene = new ArenaScene(
        {
          onPlace: (x, y) => latest.current.onPlace?.(x, y),
          onAim: (a) => latest.current.onAim?.(a), onThrow: (input) => latest.current.onThrow?.(input) ?? false,
          onReady: (a) => { api.current = a; sync(); },
        },
        { ...latest.current.textures, slammer: latest.current.slammerUrl },
      );
      game = new PhaserLib.Game({
        type: PhaserLib.AUTO, // WebGL con fallback automático a Canvas
        parent: host.current, width: VIEW.w, height: VIEW.h, backgroundColor: '#120b2e', transparent: false,
        scale: { mode: PhaserLib.Scale.FIT, autoCenter: PhaserLib.Scale.CENTER_BOTH },
        audio: { noAudio: false }, input: { activePointers: 1, touch: { capture: true } },
        render: { antialias: true, roundPixels: false }, scene,
      });
    })();
    return () => { dead = true; api.current = null; game?.destroy(true); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sync = () => {
    const a = api.current, c = latest.current; if (!a) return;
    a.setMuted(!!c.muted); a.setSlammer(c.slammerUrl, c.slammerRarity ?? null); a.setTower(c.tower ?? []); a.setView(c.view);
    if (!c.result && c.flight && (previewed.current !== c.flight.seq || previewLength.current < c.flight.flight.durationMs)) {
      previewed.current = c.flight.seq;
      previewLength.current = c.flight.flight.durationMs;
      const { flight, startedAt } = c.flight;
      void a.playResult({ ...flight, faceUp: [], faceUpCount: 0, seed: 0 }, startedAt, undefined, true);
    }
    if (!c.result && !c.flight && (played.current >= 0 || previewed.current >= 0)) {
      a.resetBoard(); a.setView(c.view);
      played.current = -1; previewed.current = -1; previewLength.current = 0;
    }
    if (c.result && c.result.seq > played.current) {
      played.current = c.result.seq; const seq = c.result.seq;
      void a.playResult(c.result.sim, c.result.startedAt, count => {
        if (api.current === a && played.current === seq) latest.current.onCount?.(seq, count);
      }).then(() => {
        if (api.current === a && played.current === seq) latest.current.onPlaybackEnd?.(seq);
      });
    }
  };
  useEffect(sync, [p.view, p.slammerUrl, p.slammerRarity, JSON.stringify(p.tower), p.flight, p.result, p.muted]);

  return <div ref={host} className="arena-host" style={{ touchAction: 'none', aspectRatio: `${VIEW.w} / ${VIEW.h}`, maxWidth: `calc(var(--arena-height, 68vh) * ${VIEW.w / VIEW.h})` }} aria-label="Arena de duelo">
    {p.overlay}
    {p.celebration && <div key={`${p.celebration.count}-${p.celebration.label}`} className={`arena-celebration tier-${p.celebration.count}`} aria-live="polite"><span>{p.celebration.label}</span>{p.celebration.count >= 3 && <small>{p.celebration.count} boca arriba</small>}</div>}
  </div>;
}
