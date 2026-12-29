import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { DuelFlight, SimResult, ThrowInput, ThrowPreview } from '@aguro/shared';
import DuelArena from './DuelArena';
import type { ArenaView, TowerItem } from './bridge';

const ACK_TIMEOUT = 4000; // ms esperando el resultado antes de destrabar (tirada perdida o rechazada)
type Step = 'place' | 'aim';

export interface ThrowPanelProps {
  /** Es mi turno y no hay animación en curso. */
  canThrow: boolean;
  turnId?: number;
  flight?: DuelFlight | null;
  result: { seq: number; sim: SimResult; startedAt?: number } | null;
  /** Imagen del tazo del tirador de turno (mío o del rival). */
  slammerUrl: string | null;
  slammerRarity?: string | null;
  tower?: TowerItem[];
  /** Lo que el rival está armando en su turno (se muestra su tazo y su dirección). */
  ghost: ThrowPreview | null;
  textures: { tower: string | null; back: string };
  muted?: boolean;
  celebration?: { count: number; label: string } | null;
  /** Incrementar para destrabar (tirada rechazada por el servidor). */
  unlockKey?: number;
  onThrow(input: ThrowInput): boolean | void | Promise<void>;
  onPreview?(p: ThrowPreview): void;
  onCount?(seq: number, count: number): void;
  onPlaybackEnd?(seq: number): void;
  extra?: ReactNode;
  overlay?: ReactNode;
}

/**
 * Tirada en 2 pasos:
 *  1) Ubicar: arrastrar el tazo dentro de la zona de lanzamiento y elegir su rotación (horizontal = de base / vertical = de canto);
 *     "Siguiente" pasa al paso 2.
 *  2) Apuntar y lanzar: arrastrar el mouse hasta el punto a golpear (la dirección va hacia el puntero; el largo del arrastre da la potencia) y soltar.
 * La escena maneja los gestos; acá se guarda la pose (para la previsualización del rival) y se arma el input final.
 */
export default function ThrowPanel(p: ThrowPanelProps) {
  const [step, setStep] = useState<Step>('place');
  const [pose, setPose] = useState({ x: 0, y: 0, tilt: 0 }), [aim, setAim] = useState<number | null>(null), [sent, setSent] = useState(false);
  const active = p.canThrow && !sent;

  const preparedTurn = useRef<number>();
  useLayoutEffect(() => {
    if (!p.canThrow || (p.turnId !== undefined && preparedTurn.current === p.turnId)) return;
    preparedTurn.current = p.turnId;
    setSent(false); setStep('place'); setAim(null);
    setPose(pose => ({ ...pose, x: 0, y: 0 }));
  }, [p.canThrow, p.turnId]);
  useEffect(() => { setSent(false); }, [p.unlockKey]);
  useEffect(() => { if (!sent || p.onPreview) return; const t = setTimeout(() => setSent(false), ACK_TIMEOUT); return () => clearTimeout(t); }, [sent, p.onPreview]);

  // Previsualización para el rival (el servidor limita la frecuencia y solo la acepta de quien tiene el turno).
  useEffect(() => {
    if (!active || !p.onPreview) return;
    const t = setTimeout(() => p.onPreview!({ x: pose.x, y: pose.y, tilt: pose.tilt, angle: step === 'aim' ? aim : null }), 60);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, step, pose, aim]);

  const view: ArenaView = useMemo(() => active
    ? { mode: step, pose, angle: null }
    : { mode: sent ? 'pending' : 'idle', pose: p.ghost ?? (sent ? pose : { x: 0, y: 0, tilt: 0 }), angle: p.ghost?.angle ?? null },
  [active, step, pose, p.ghost, sent]);

  const horizontal = pose.tilt < 0.5;
  return (
    <>
      <DuelArena view={view} overlay={p.overlay} slammerUrl={p.slammerUrl} slammerRarity={p.slammerRarity} tower={p.tower} flight={p.flight} result={p.result} textures={p.textures} muted={p.muted} celebration={p.celebration} onCount={p.onCount} onPlaybackEnd={p.onPlaybackEnd}
        onPlace={(x, y) => setPose((o) => ({ ...o, x, y }))} onAim={setAim}
        onThrow={input => {
          if (!active || step !== 'aim' || p.onThrow(input) === false) return false;
          setSent(true); setAim(null);
          return true;
        }} />
      <div className="throw-controls">
        {active && step === 'place' && (
          <>
            <div className="rot-choice" role="group" aria-label="Rotación del tazo">
              <button className={`btn sm ${horizontal ? '' : 'alt'}`} aria-pressed={horizontal} onClick={() => setPose((o) => ({ ...o, tilt: 0 }))}>⬭ Horizontal</button>
              <button className={`btn sm ${horizontal ? 'alt' : ''}`} aria-pressed={!horizontal} onClick={() => setPose((o) => ({ ...o, tilt: 1 }))}>▮ Vertical</button>
            </div>
            <small className="muted">{horizontal ? 'Horizontal (de base): mueve más tazos, pero giran al azar.' : 'Vertical (de canto): mueve menos tazos, pero los da vuelta más seguido.'}</small>
            <button className="btn" onClick={() => setStep('aim')}>Siguiente →</button>
          </>
        )}
        {active && step === 'aim' && <button className="btn sm alt" onClick={() => setStep('place')}>← Volver</button>}
        {p.extra}
      </div>
    </>
  );
}
