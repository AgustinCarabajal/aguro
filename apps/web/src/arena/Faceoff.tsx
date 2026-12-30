import { useEffect, useState, type CSSProperties } from 'react';
import { PVP_PRESENTATION, type DuelPresentation, type DuelSnapshot } from '@aguro/shared';
import { DEFAULT_TAZO_BACK } from './bridge';
import { PearlIcon } from '../components/PearlIcon';

const TOSS_REVEAL_MS = 1850;

export function PlayerIdentity({ name, avatar }: { name: string; avatar?: string | null }) {
  return <span className="pvp-player">
    {avatar ? <img className="pvp-avatar" src={avatar} alt="" /> :
      <span className="pvp-avatar pvp-initial" aria-hidden="true">{Array.from(name)[0]?.toUpperCase()}</span>}
    <span title={name}>{name}</span>
  </span>;
}

export default function Faceoff({ presentation, snapshot, clockOffset }: {
  presentation: DuelPresentation;
  snapshot: DuelSnapshot;
  clockOffset: number;
}) {
  const startsAt = presentation.startedAt - clockOffset;
  const elapsedNow = () => Math.max(0, Date.now() - startsAt);
  const [elapsed, setElapsed] = useState(elapsedNow);
  useEffect(() => {
    if (presentation.kind === 'turn') return;
    const boundaries = [PVP_PRESENTATION.versusMs, PVP_PRESENTATION.versusMs + TOSS_REVEAL_MS];
    let timer: ReturnType<typeof setTimeout>;
    const update = () => {
      const elapsed = Math.max(0, Date.now() - startsAt);
      setElapsed(elapsed);
      const next = boundaries.find(boundary => boundary > elapsed);
      if (next !== undefined) timer = setTimeout(update, next - elapsed);
    };
    update();
    return () => clearTimeout(timer);
  }, [presentation.kind, startsAt]);

  const winner = presentation.side;
  const identity = (side: 0 | 1) => <PlayerIdentity name={snapshot.names[side]} avatar={snapshot.avatars[side]} />;
  if (presentation.kind === 'turn') return (
    <div className="pvp-next pearl-glass" role="status" data-local={winner === snapshot.you}>
      <b><PearlIcon name="spark" /> {winner === snapshot.you ? 'Tu turno' : 'Turno del rival'}</b>
      {identity(winner)}
    </div>
  );
  if (elapsed < PVP_PRESENTATION.versusMs) return (
    <div className="pvp-faceoff" aria-label={`${snapshot.names[0]} contra ${snapshot.names[1]}`}>
      <div className="pvp-faceoff-side side-a">{identity(0)}</div>
      <div className="pvp-versus-badge" aria-hidden="true"><PearlIcon name="orbit" /><strong>VS</strong><PearlIcon name="spark" /></div>
      <div className="pvp-faceoff-side side-b">{identity(1)}</div>
    </div>
  );
  return <Toss snapshot={snapshot} winner={winner} elapsed={elapsed - PVP_PRESENTATION.versusMs} />;
}

function Toss({ snapshot, winner, elapsed }: { snapshot: DuelSnapshot; winner: 0 | 1; elapsed: number }) {
  const [offset] = useState(elapsed);
  const revealed = elapsed >= TOSS_REVEAL_MS;
  const style = {
    '--toss-angle': winner === 0 ? '1440deg' : '1620deg',
    '--toss-delay': `-${offset}ms`,
  } as CSSProperties;
  return <div className={`pvp-toss ${revealed ? 'revealed' : ''}`}>
    <div className="pvp-toss-flight" style={style} aria-hidden="true">
      <div className={`pvp-toss-coin winner-${winner}`}>
        {[0, 1].map(i => {
          const front = snapshot.slammers[i]?.imageUrl;
          return <img key={i} src={front ?? DEFAULT_TAZO_BACK} className={front ? undefined : 'pvp-toss-default-back'} alt="" />;
        })}
      </div>
    </div>
    {revealed && <div className="pvp-toss-winner pearl-glass" role="status">
      <PlayerIdentity name={snapshot.names[winner]} avatar={snapshot.avatars[winner]} />
      <small><PearlIcon name="spark" /> {winner === snapshot.you ? 'Empezás vos' : 'Empieza el rival'}</small>
    </div>}
  </div>;
}
