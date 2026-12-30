import { CFG, type DuelSnapshot, type Side } from '@aguro/shared';
import { PearlIcon } from '../components/PearlIcon';
import { PlayerIdentity } from './Faceoff';

const GOAL = CFG.match.winScore;

function TurnClock({ remainingMs, ended }: { remainingMs: number | null; ended: boolean }) {
  const ratio = Math.min(1, Math.max(0, (remainingMs ?? 0) / CFG.turn.timeoutMs));
  const seconds = Math.ceil(Math.max(0, remainingMs ?? 0) / 1000);
  const color = `hsl(${338 - ratio * 131} ${65 + 13 * (1 - ratio)}% 76%)`;
  const label = ended ? 'Duelo terminado' : remainingMs === null ? 'Temporizador en pausa' : `${seconds} segundos restantes`;
  return (
    <div className="pvp-turn-clock" role="timer" aria-label={label} data-running={remainingMs !== null}>
      <svg viewBox="0 0 64 64" aria-hidden="true">
        <circle className="pvp-clock-track" cx="32" cy="32" r="27" />
        <circle className="pvp-clock-arc" cx="32" cy="32" r="27" pathLength="100"
          stroke={color} strokeDasharray="100" strokeDashoffset={100 * (1 - ratio)} transform="rotate(-90 32 32)" />
        <path className="pvp-clock-orbit" d="M3 41c4 8 20 7 36-1s25-18 21-25" />
      </svg>
      {remainingMs === null ? <PearlIcon name="clock" /> : <b>{seconds}<small>s</small></b>}
    </div>
  );
}

export function DuelHud({ snapshot, scores, active, pulse, remainingMs, ended }: {
  snapshot: DuelSnapshot;
  scores: [number, number];
  active: Side | null;
  pulse: Side | null;
  remainingMs: number | null;
  ended: boolean;
}) {
  const card = (side: Side) => {
    const name = snapshot.names[side], score = scores[side], playing = active === side;
    return (
      <section className="pvp-hud-player pearl-glass" data-side={side} data-active={playing} aria-label={name}>
        <PlayerIdentity name={name} avatar={snapshot.avatars[side]} />
        <div className="pvp-hud-score">
          <b key={score} className={pulse === side ? 'pvp-score-point' : undefined}>{score}</b><span>/ {GOAL}</span>
        </div>
        <div className="pvp-hud-meter" role="progressbar" aria-label={`Puntos de ${name}`}
          aria-valuemin={0} aria-valuenow={Math.min(score, GOAL)} aria-valuemax={GOAL}>
          <span style={{ transform: `scaleX(${Math.min(1, score / GOAL)})` }} />
        </div>
        {playing && <PearlIcon name="spark" className="pvp-hud-spark" />}
      </section>
    );
  };
  return (
    <div className="pvp-hud" aria-label="Marcador del duelo">
      {card(0)}
      <TurnClock remainingMs={remainingMs} ended={ended} />
      {card(1)}
    </div>
  );
}
