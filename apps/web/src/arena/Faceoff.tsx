import { useEffect, useState, type CSSProperties } from 'react';
import { PVP_PRESENTATION, type DuelPresentation, type DuelSnapshot } from '@aguro/shared';

export function PlayerIdentity({ name, avatar }: { name: string; avatar?: string | null }) {
  return <span className="pvp-player">
    {avatar ? <img className="pvp-avatar" src={avatar} alt="" /> :
      <span className="pvp-avatar pvp-initial" aria-hidden="true">{Array.from(name)[0]?.toUpperCase()}</span>}
    <span>{name}</span>
  </span>;
}

export default function Faceoff({ presentation, snapshot, clockOffset }: {
  presentation: DuelPresentation;
  snapshot: DuelSnapshot;
  clockOffset: number;
}) {
  const elapsedNow = () => Math.max(0, Date.now() + clockOffset - presentation.startedAt);
  const [elapsed, setElapsed] = useState(elapsedNow);
  useEffect(() => {
    const timer = window.setInterval(() => setElapsed(elapsedNow()), 55);
    return () => window.clearInterval(timer);
  }, [presentation.startedAt, clockOffset]);

  const winner = presentation.side;
  const identity = (side: 0 | 1) => <PlayerIdentity name={snapshot.names[side]} avatar={snapshot.avatars[side]} />;
  if (presentation.kind === 'turn') return (
    <div className="pvp-next" role="status">{identity(winner)}
      <small>{winner === snapshot.you ? 'TU TURNO' : 'TURNO DEL RIVAL'}</small>
    </div>
  );
  if (elapsed < PVP_PRESENTATION.versusMs) return (
    <div className="pvp-faceoff" aria-label={`${snapshot.names[0]} contra ${snapshot.names[1]}`}>
      <div className="pvp-faceoff-side side-a">{identity(0)}</div>
      <strong className="pvp-vs">VS</strong>
      <div className="pvp-faceoff-side side-b">{identity(1)}</div>
    </div>
  );
  return <Toss snapshot={snapshot} winner={winner} elapsed={elapsed - PVP_PRESENTATION.versusMs} />;
}

function Toss({ snapshot, winner, elapsed }: { snapshot: DuelSnapshot; winner: 0 | 1; elapsed: number }) {
  const [offset] = useState(elapsed);
  const revealed = elapsed >= 1850;
  const style = {
    '--toss-angle': winner === 0 ? '1440deg' : '1620deg',
    '--toss-delay': `-${offset}ms`,
  } as CSSProperties;
  return <div className={`pvp-toss ${revealed ? 'revealed' : ''}`}>
    <div className="pvp-toss-flight" style={style} aria-hidden="true">
      <div className={`pvp-toss-coin winner-${winner}`}>
        {[0, 1].map(i => <img key={i} src={snapshot.slammers[i]?.imageUrl ?? '/tazos/back-aguro.png'} alt="" />)}
      </div>
    </div>
    {revealed && <div className="pvp-toss-winner" role="status">
      <PlayerIdentity name={snapshot.names[winner]} avatar={snapshot.avatars[winner]} />
      <small>{winner === snapshot.you ? 'Empezás vos' : 'Empieza el rival'}</small>
    </div>}
  </div>;
}
