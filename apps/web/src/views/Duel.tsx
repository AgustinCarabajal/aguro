import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { DuelSnapshot, SimResult, ThrowInput, ThrowPreview } from '@aguro/shared';
import { CFG } from '@aguro/shared';
import ThrowPanel from '../arena/ThrowPanel';
import { getSocket } from '../lib/socket';
import { useMe } from '../lib/session';
import { useFetch } from '../lib/useFetch';

/** HUD en React; el tablero y el combate en Phaser. Los puntajes se muestran DESPUÉS de la animación. */
export default function Duel() {
  const { id = '' } = useParams(), nav = useNavigate(), { refresh } = useMe();
  const [snap, setSnap] = useState<DuelSnapshot | null>(null), [err, setErr] = useState('');
  const [scores, setScores] = useState<[number, number]>([0, 0]), [turn, setTurn] = useState<0 | 1>(0), [phase, setPhase] = useState<'normal' | 'tiebreak'>('normal');
  const [deadline, setDeadline] = useState(0), [now, setNow] = useState(Date.now()), [playing, setPlaying] = useState(false);
  const [result, setResult] = useState<{ seq: number; sim: SimResult } | null>(null), [lastPts, setLastPts] = useState<{ side: 0 | 1; points: number; auto: boolean } | null>(null);
  const [end, setEnd] = useState<{ winner: 0 | 1; reason: string } | null>(null), [opp, setOpp] = useState<{ connected: boolean; graceUntil?: number }>({ connected: true });
  const [unlockKey, setUnlockKey] = useState(0), [ghost, setGhost] = useState<ThrowPreview | null>(null), [resultSide, setResultSide] = useState<0 | 1>(0), [muted, setMuted] = useState(false);
  const seq = useRef(0), pending = useRef<Record<number, { scores: [number, number]; points: number; side: 0 | 1; auto: boolean }>>({});
  const main = useFetch<{ tazos: { imageUrl: string; isMain: boolean; rarity?: string }[] }>('/collection');

  useEffect(() => {
    const s = getSocket();
    const join = () => s.emit('duel:join', { duelId: id }, (r) => {
      if (!r.ok || !r.snapshot) return setErr('Sala no disponible');
      const sn = r.snapshot; setSnap(sn); setScores(sn.scores); setTurn(sn.turn); setPhase(sn.phase); setDeadline(sn.turnDeadline); seq.current = sn.seq;
    });
    join(); s.on('connect', join); // reconexión: re-join idempotente + snapshot
    s.on('duel:preview', setGhost);
    s.on('duel:turn', (t) => { setGhost(null); seq.current = t.seq - 1; setTurn(t.turn); setPhase(t.phase); setDeadline(t.deadline); });
    s.on('duel:result', (r) => { pending.current[r.seq] = { scores: r.scores, points: r.points, side: r.side, auto: r.auto }; seq.current = r.seq; setGhost(null); setResultSide(r.side); setPlaying(true); setResult({ seq: r.seq, sim: r.sim }); });
    s.on('duel:end', (e) => { setEnd(e); void refresh(); });
    s.on('duel:opponent', setOpp);
    s.on('error:msg', (e) => { setErr(e.message); setUnlockKey((k) => k + 1); setTimeout(() => setErr(''), 3500); }); // tirada rechazada: avisar y destrabar el tazo
    const tick = setInterval(() => setNow(Date.now()), 250);
    return () => { clearInterval(tick); ['connect', 'duel:preview', 'duel:turn', 'duel:result', 'duel:end', 'duel:opponent', 'error:msg'].forEach((e) => s.off(e as any)); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const onThrow = useCallback((input: ThrowInput) => getSocket().emit('duel:throw', { duelId: id, seq: seq.current + 1, input }), [id]);
  const onPreview = useCallback((preview: ThrowPreview) => getSocket().emit('duel:preview', { duelId: id, preview }), [id]);
  const onPlaybackEnd = useCallback((s: number) => {
    const p = pending.current[s]; if (p) { setScores(p.scores); setLastPts({ side: p.side, points: p.points, auto: p.auto }); delete pending.current[s]; }
    setPlaying(false);
  }, []);

  if (err && !snap) return <div className="card"><p className="err">{err}</p><button className="btn" onClick={() => nav('/play')}>Volver</button></div>;
  if (!snap) return <p className="muted">Entrando a la sala…</p>;

  const mine = snap.you, myTurn = turn === mine && !end && !playing, left = Math.max(0, Math.ceil((deadline - now) / 1000));
  // Tazo del tirador de turno: durante la animación el de quien tiró; fuera de ella, el de a quien le toca (así ves el del rival en su turno).
  const mainUrl = main.data?.tazos.find((t) => t.isMain)?.imageUrl ?? null;
  // El tirador golpea la torre del rival; los dos ven el principal del tirador y los 5 tazos de la torre que recibe el golpe.
  const slSide = playing ? resultSide : turn;
  const slammer = snap.slammers?.[slSide] ?? (slSide === mine ? main.data?.tazos.find((t) => t.isMain) ?? null : null);
  const slammerUrl = slammer?.imageUrl ?? null, slammerRarity = slammer?.rarity ?? null;
  const tower = (snap.towers?.[(1 - slSide) as 0 | 1] ?? []).map((t) => ({ url: t?.imageUrl ?? null, rarity: t?.rarity ?? null }));
  return (
    <div className="duel">
      <div className="hud">
        {[0, 1].map((i) => (
          <div key={i} className={`score ${turn === i && !end ? 'turn' : ''} ${i === mine ? 'me' : ''}`}>
            <small>{snap.names[i]}{i === mine ? ' (vos)' : ''}</small><b>{scores[i]}</b><small>/ {CFG.match.winScore}</small>
          </div>
        ))}
        <div className="timer" aria-live="polite">{end ? '—' : playing ? '…' : `${left}s`}</div>
      </div>
      {phase === 'tiebreak' && <div className="banner">⚔️ ¡Desempate 14-14! Gana la mayor tirada</div>}
      {err && <div className="banner warn" role="alert">{err}</div>}
      {!opp.connected && <div className="banner warn">Rival desconectado · gana por abandono en {Math.max(0, Math.ceil(((opp.graceUntil ?? 0) - now) / 1000))}s</div>}
      <ThrowPanel canThrow={myTurn} unlockKey={unlockKey} result={result} muted={muted} slammerUrl={slammerUrl} slammerRarity={slammerRarity} tower={tower} ghost={ghost}
        textures={{ tower: null, back: '/tazos/back.png' }} onThrow={onThrow} onPreview={onPreview} onPlaybackEnd={onPlaybackEnd}
        extra={<button className="btn sm alt" onClick={() => setMuted(!muted)} aria-label="Sonido">{muted ? '🔇' : '🔊'}</button>} />
      <p className="muted center">{end || playing ? '' : myTurn ? '' : `Turno de ${snap.names[turn]}: mirá cómo arma su tirada…`}</p>
      {lastPts && <p className="center">Última tirada: <b>{snap.names[lastPts.side]}</b> +{lastPts.points}{lastPts.auto ? ' (timeout)' : ''}</p>}
      {end && !playing && (
        <div className="modal"><div className="modal-card center">
          <h2>{end.winner === mine ? '🏆 ¡Ganaste!' : 'Perdiste'}</h2>
          <p>{scores[0]} – {scores[1]} · {end.reason === 'score' ? '' : `por ${end.reason}`}</p>
          {snap.mode === 'bet' && <p>{end.winner === mine ? 'Te quedás con ambos tazos.' : 'Tu tazo apostado pasó al rival.'}</p>}
          <button className="btn" onClick={() => nav('/play')}>Volver al lobby</button>
        </div></div>
      )}
    </div>
  );
}
