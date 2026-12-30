import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { DuelFlight, SimResult, ThrowInput, ThrowPreview } from '@aguro/shared';
import DuelArena from './DuelArena';
import type { ArenaView, TowerItem } from './bridge';
import { PearlIcon } from '../components/PearlIcon';
import './pvp-ui.css';

const ACK_TIMEOUT = 4000; // ms esperando el resultado antes de destrabar (tirada perdida o rechazada)
type Step = 'place' | 'aim';

export interface ThrowPanelProps {
  /** Es mi turno y no hay animación en curso. */
  canThrow: boolean;
  turnId?: number;
  flight?: DuelFlight | null;
  result: { seq: number; sim: SimResult; startedAt?: number; revealAt?: number } | null;
  /** Imagen del tazo del tirador de turno (mío o del rival). */
  slammerUrl: string | null;
  slammerRarity?: string | null;
  tower?: TowerItem[];
  /** Lo que el rival está armando en su turno (se muestra su tazo y su dirección). */
  ghost: ThrowPreview | null;
  textures: { tower: string | null; back: string };
  muted?: boolean;
  towerFrame?: string | null;
  /** Incrementar para destrabar (tirada rechazada por el servidor). */
  unlockKey?: number;
  onThrow(input: ThrowInput): boolean | void | Promise<void>;
  onPreview?(p: ThrowPreview): void;
  onCount?(seq: number, count: number, bonus?: boolean): void;
  onPlaybackEnd?(seq: number): void;
  extra?: ReactNode;
  overlay?: ReactNode;
}

/**
 * Tirada en 2 pasos:
 *  1) Ubicar: arrastrar el tazo dentro de la zona de lanzamiento y elegir su rotación (horizontal = de base / vertical = de canto);
 *     El botón de confirmación pasa al paso 2.
 *  2) Apuntar y lanzar: arrastrar el mouse hasta el punto a golpear (la dirección va hacia el puntero; el largo del arrastre da la potencia) y soltar.
 * La escena maneja los gestos; acá se guarda la pose (para la previsualización del rival) y se arma el input final.
 */
export default memo(function ThrowPanel(p: ThrowPanelProps) {
  const [step, setStep] = useState<Step>('place');
  const [tilt, setTilt] = useState(0), [sent, setSent] = useState(false);
  const position = useRef({ x: 0, y: 0 }), aim = useRef<number | null>(null);
  const [poseVersion, setPoseVersion] = useState(0);
  const orientationHint = useId();
  const preview = useRef(p.onPreview); preview.current = p.onPreview;
  const active = p.canThrow && !sent;

  const preparedTurn = useRef<number>();
  useLayoutEffect(() => {
    if (!p.canThrow || (p.turnId !== undefined && preparedTurn.current === p.turnId)) return;
    preparedTurn.current = p.turnId;
    setSent(false); setStep('place'); aim.current = null;
    position.current = { x: 0, y: 0 };
    setPoseVersion(version => version + 1);
  }, [p.canThrow, p.turnId]);
  useEffect(() => { setSent(false); }, [p.unlockKey]);
  useEffect(() => { if (!sent || p.onPreview) return; const t = setTimeout(() => setSent(false), ACK_TIMEOUT); return () => clearTimeout(t); }, [sent, p.onPreview]);

  const sendsPreview = !!p.onPreview;
  useEffect(() => {
    if (!active || !sendsPreview) return;
    let last: ThrowPreview | undefined;
    const send = () => {
      const { x, y } = position.current, angle = step === 'aim' ? aim.current : null;
      if (last && Math.abs(x - last.x) < 0.001 && Math.abs(y - last.y) < 0.001 && angle === last.angle) return;
      last = { x, y, tilt, angle };
      preview.current?.(last);
    };
    const timer = setInterval(send, 75);
    return () => clearInterval(timer);
  }, [active, sendsPreview, step, tilt, p.turnId]);

  const view: ArenaView = useMemo(() => {
    const pose = { ...position.current, tilt };
    return active
      ? { mode: step, pose, angle: null }
      : { mode: sent ? 'pending' : 'idle', pose: p.ghost ?? (sent ? pose : { x: 0, y: 0, tilt: 0 }), angle: p.ghost?.angle ?? null };
  }, [active, step, tilt, poseVersion, p.ghost, sent]);

  const horizontal = tilt < 0.5;
  const placing = active && step === 'place';
  const aiming = active && step === 'aim';
  const selectOrientation = (orientation: 0 | 1) => {
    if (orientation === tilt) return;
    if (!p.muted) navigator.vibrate?.(8);
    setTilt(orientation);
  };
  const confirmPosition = () => {
    if (!p.muted) navigator.vibrate?.(12);
    setStep('aim');
  };
  const overlay = (
    <>
      {p.overlay}
      <div className="pvp-arena-controls">
        <div className="pvp-orientation pearl-glass pvp-stage-control" role="group" aria-label="Orientación del tazo"
          data-visible={placing} aria-hidden={!placing}>
          <button type="button" className="pvp-icon-button" aria-label="Horizontal, de base" title="Horizontal"
            aria-describedby={orientationHint} aria-pressed={horizontal} disabled={!placing} onClick={() => selectOrientation(0)}><PearlIcon name="pogFlat" /></button>
          <button type="button" className="pvp-icon-button" aria-label="Vertical, de canto" title="Vertical"
            aria-describedby={orientationHint} aria-pressed={!horizontal} disabled={!placing} onClick={() => selectOrientation(1)}><PearlIcon name="pogUpright" /></button>
          <span id={orientationHint} className="pvp-sr-only">
            {horizontal ? 'De base: mueve más tazos.' : 'De canto: da vuelta más tazos.'}
          </span>
        </div>
        <button type="button" className="pvp-icon-button pvp-confirm pvp-stage-control" data-visible={placing} disabled={!placing}
          aria-hidden={!placing} aria-label="Confirmar posición" title="Confirmar posición" onClick={confirmPosition}><PearlIcon name="check" /></button>
        <button type="button" className="pvp-icon-button pvp-back-position pvp-stage-control" data-visible={aiming} disabled={!aiming}
          aria-hidden={!aiming} aria-label="Volver a ubicar el tazo" title="Volver a ubicar" onClick={() => setStep('place')}><PearlIcon name="arrow" /></button>
        {active && <p key={step} className="pvp-gesture-tip" aria-hidden="true">{placing ? 'Arrastrá para ubicar' : 'Arrastrá y soltá para lanzar'}</p>}
        {p.extra && <div className="pvp-arena-extra">{p.extra}</div>}
      </div>
    </>
  );
  return (
      <DuelArena view={view} overlay={overlay} slammerUrl={p.slammerUrl} slammerRarity={p.slammerRarity} tower={p.tower} towerFrame={p.towerFrame} flight={p.flight} result={p.result} textures={p.textures} muted={p.muted} onCount={p.onCount} onPlaybackEnd={p.onPlaybackEnd}
        onPlace={(x, y) => { position.current.x = x; position.current.y = y; }} onAim={angle => { aim.current = angle; }}
        onThrow={input => {
          if (!active || step !== 'aim' || p.onThrow(input) === false) return false;
          setSent(true); aim.current = null;
          return true;
        }} />
  );
});
