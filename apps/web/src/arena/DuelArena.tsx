import { VIEW } from './projection';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type Phaser from 'phaser';
import type { DuelFlight, SimResult, ThrowInput } from '@aguro/shared';
import type { ArenaApi, ArenaResolution, ArenaTextures, ArenaView, TowerItem } from './bridge';
import { ResultReveal } from './ResultReveal';

export interface DuelArenaProps {
  view: ArenaView;
  overlay?: ReactNode;
  /** Imagen del tazo del tirador de turno (el mío o el del rival). */
  slammerUrl: string | null;
  slammerRarity?: string | null;
  tower?: TowerItem[];
  /** Cada resultado nuevo (por `seq`) se reproduce una sola vez. */
  flight?: DuelFlight | null;
  result: { seq: number; sim: SimResult; startedAt?: number; revealAt?: number } | null;
  textures: Omit<ArenaTextures, 'slammer'>;
  muted?: boolean;
  towerFrame?: string | null;
  onPlace?(x: number, y: number): void;
  onAim?(angle: number | null): void;
  onThrow?(input: ThrowInput): boolean;
  onCount?(seq: number, count: number, bonus?: boolean): void;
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
  const [reveal, setReveal] = useState<{ seq: number; count: number; resolution: ArenaResolution; tower: TowerItem[]; frame?: string | null } | null>(null);

  useEffect(() => {
    let game: Phaser.Game | undefined, dead = false;
    (async () => {
      const [{ default: PhaserLib }, { ArenaScene }] = await Promise.all([import('phaser'), import('./ArenaScene')]);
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
        // Phaser dibuja el escenario y los efectos 2D. Three usa el único contexto WebGL.
        type: PhaserLib.CANVAS,
        parent: host.current, width: VIEW.w, height: VIEW.h, backgroundColor: '#120b2e', transparent: false,
        scale: { mode: PhaserLib.Scale.FIT, autoCenter: PhaserLib.Scale.CENTER_BOTH },
        audio: { noAudio: false }, input: { activePointers: 1, touch: { capture: true } },
        render: { antialias: true, roundPixels: false, clearBeforeRender: false }, scene,
      });
    })();
    return () => {
      dead = true;
      api.current = null;
      if (game) {
        game.destroy(true);
        if (!game.loop.running) game.loop.wake();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const syncPlayback = () => {
    const a = api.current, c = latest.current; if (!a) return;
    if (!c.result && c.flight && (previewed.current !== c.flight.seq || previewLength.current < c.flight.flight.durationMs)) {
      previewed.current = c.flight.seq;
      previewLength.current = c.flight.flight.durationMs;
      const { flight, startedAt } = c.flight;
      void a.playResult({ ...flight, faceUp: [], faceUpCount: 0, seed: 0 }, startedAt, { provisional: true });
    }
    if (!c.result && !c.flight && (played.current >= 0 || previewed.current >= 0)) {
      a.resetBoard(); a.setView(c.view);
      setReveal(null);
      played.current = -1; previewed.current = -1; previewLength.current = 0;
    }
    if (c.result && c.result.seq > played.current) {
      played.current = c.result.seq; const seq = c.result.seq;
      const { sim, startedAt, revealAt } = c.result;
      void a.playResult(sim, startedAt, {
        revealAt,
        onResolution: resolution => {
          if (api.current === a && played.current === seq) setReveal({ seq, count: sim.faceUpCount, resolution, tower: c.tower ?? [], frame: c.towerFrame });
        },
        onCount: (count, bonus) => {
          if (api.current === a && played.current === seq) latest.current.onCount?.(seq, count, bonus);
        },
      }).then(() => {
        if (api.current === a && played.current === seq) {
          setReveal(null);
          latest.current.onPlaybackEnd?.(seq);
        }
      });
    }
  };
  const sync = () => {
    const a = api.current, c = latest.current; if (!a) return;
    a.setMuted(!!c.muted);
    a.setSlammer(c.slammerUrl, c.slammerRarity);
    a.setTower(c.tower ?? []);
    a.setView(c.view);
    syncPlayback();
  };
  useEffect(() => { api.current?.setMuted(!!p.muted); }, [p.muted]);
  useEffect(() => { api.current?.setSlammer(p.slammerUrl, p.slammerRarity); }, [p.slammerUrl, p.slammerRarity]);
  useEffect(() => { api.current?.setTower(p.tower ?? []); }, [p.tower]);
  useEffect(() => { api.current?.setView(p.view); }, [p.view]);
  useEffect(syncPlayback, [p.flight, p.result]);

  return <div ref={host} className="arena-host" style={{ touchAction: 'none', aspectRatio: `${VIEW.w} / ${VIEW.h}`, maxWidth: `calc(var(--arena-height, 68vh) * ${VIEW.w / VIEW.h})` }} aria-label="Arena de duelo">
    {p.overlay}
    {reveal && reveal.seq === p.result?.seq && <ResultReveal key={reveal.seq} arena={host} {...reveal} />}
  </div>;
}
