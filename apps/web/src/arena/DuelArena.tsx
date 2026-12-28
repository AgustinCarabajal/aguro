import { useEffect, useRef } from 'react';
import type Phaser from 'phaser';
import type { SimResult } from '@aguro/shared';
import type { ArenaApi, ArenaTextures, ArenaView, TowerItem } from './bridge';

export interface DuelArenaProps {
  view: ArenaView;
  /** Imagen del tazo del tirador de turno (el mío o el del rival). */
  slammerUrl: string | null;
  slammerRarity?: string | null;
  tower?: TowerItem[];
  /** Cada resultado nuevo (por `seq`) se reproduce una sola vez. */
  result: { seq: number; sim: SimResult } | null;
  textures: Omit<ArenaTextures, 'slammer'>;
  muted?: boolean;
  onPlace?(x: number, y: number): void;
  onAim?(angle: number | null): void;
  onThrow?(angle: number, power: number): void;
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
  const played = useRef(-1);

  useEffect(() => {
    let game: Phaser.Game | undefined, dead = false;
    (async () => {
      const [{ default: PhaserLib }, { ArenaScene }, { VIEW }] = await Promise.all([import('phaser'), import('./ArenaScene'), import('./projection')]);
      if (dead || !host.current) return;
      const scene = new ArenaScene(
        {
          onPlace: (x, y) => latest.current.onPlace?.(x, y),
          onAim: (a) => latest.current.onAim?.(a), onThrow: (a, w) => latest.current.onThrow?.(a, w),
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
    if (c.result && c.result.seq !== played.current) {
      played.current = c.result.seq; const seq = c.result.seq;
      void a.playResult(c.result.sim).then(() => { latest.current.onPlaybackEnd?.(seq); a.setView(latest.current.view); });
    }
  };
  useEffect(sync, [p.view, p.slammerUrl, p.slammerRarity, JSON.stringify(p.tower), p.result, p.muted]);

  return <div ref={host} className="arena-host" style={{ touchAction: 'none' }} aria-label="Arena de duelo" />;
}
