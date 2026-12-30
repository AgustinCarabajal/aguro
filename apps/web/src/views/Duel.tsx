import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { DuelActionState, DuelFlight, DuelPresentation, DuelSnapshot, DuelResult, ServerToClient, SimResult, ThrowInput, ThrowPreview } from '@aguro/shared';
import Faceoff from '../arena/Faceoff';
import { DuelHud } from '../arena/DuelHud';
import ThrowPanel from '../arena/ThrowPanel';
import { DEFAULT_TAZO_BACK } from '../arena/bridge';
import { getSocket } from '../lib/socket';
import { useMe } from '../lib/session';
import { useFetch } from '../lib/useFetch';
import { PearlIcon } from '../components/PearlIcon';

const ARENA_TEXTURES = { tower: null, back: DEFAULT_TAZO_BACK };
const END_REASON = { score: '', forfeit: 'Abandono', disconnect: 'Desconexión', timeout: 'Tiempo agotado' };

/** HUD en React; el tablero y el combate en Phaser. Los puntajes se muestran DESPUÉS de la animación. */
export default function Duel() {
  const { id = '' } = useParams();
  return <Match key={id} id={id} />;
}

function Match({ id }: { id: string }) {
  const nav = useNavigate(), { refresh } = useMe();
  const [snap, setSnap] = useState<DuelSnapshot | null>(null), [err, setErr] = useState('');
  const [scores, setScores] = useState<[number, number]>([0, 0]), [turn, setTurn] = useState<0 | 1>(0), [phase, setPhase] = useState<'normal' | 'tiebreak'>('normal');
  const [presentation, setPresentation] = useState<DuelPresentation>();
  const [actionState, setActionState] = useState<DuelActionState>('waiting_for_players');
  const [deadline, setDeadline] = useState(0), [now, setNow] = useState(Date.now()), [playing, setPlaying] = useState(false);
  const [flight, setFlight] = useState<DuelFlight | null>(null);
  const [result, setResult] = useState<{ seq: number; sim: SimResult; startedAt: number; revealAt?: number } | null>(null), [lastPts, setLastPts] = useState<{ side: 0 | 1; points: number; auto: boolean } | null>(null);
  const [end, setEnd] = useState<Pick<Parameters<ServerToClient['duel:end']>[0], 'winner' | 'reason'> | null>(null), [opp, setOpp] = useState<{ connected: boolean; graceUntil?: number }>({ connected: true });
  const [unlockKey, setUnlockKey] = useState(0), [ghost, setGhost] = useState<ThrowPreview | null>(null), [resultSide, setResultSide] = useState<0 | 1>(0), [muted, setMuted] = useState(false);
  const seq = useRef(0), submitted = useRef(false), offset = useRef(0), finished = useRef(false);
  const pending = useRef<DuelResult | null>(null);
  const afterPlayback = useRef<(() => void)[]>([]);
  const [ready, setReady] = useState(false);
  const main = useFetch<{ tazos: { imageUrl: string; isMain: boolean; rarity?: string }[] }>('/collection');

  useEffect(() => {
    const s = getSocket();
    let generation = 0, currentDeadline = 0, turnSeq = 0, errorTimer: ReturnType<typeof setTimeout> | undefined;
    const wait = (completed: number, side: 0 | 1, until: number, serverNow: number) => {
      offset.current = serverNow - Date.now();
      seq.current = completed;
      currentDeadline = until;
      turnSeq = completed + 1;
      submitted.current = false;
      pending.current = null;
      setPresentation(undefined); setFlight(null); setResult(null); setPlaying(false); setGhost(null);
      setTurn(side); setDeadline(until - offset.current); setNow(Date.now());
      setActionState('waiting_for_player');
    };
    const replay = (r: DuelResult) => {
      if (finished.current || r.duelId !== id || r.seq <= seq.current) return;
      seq.current = r.seq;
      pending.current = r;
      afterPlayback.current = [];
      setScores(r.previousScores);
      setTurn(r.side); setActionState('turn_transition'); setDeadline(0);
      setGhost(null); setResultSide(r.side); setPlaying(true);
      setFlight(null);
      setResult({ seq: r.seq, sim: r.sim, startedAt: r.startedAt - offset.current, revealAt: r.revealAt === undefined ? undefined : r.revealAt - offset.current });
    };
    const startFlight: ServerToClient['duel:flight'] = f => {
      if (finished.current || f.duelId !== id || f.seq !== seq.current + 1) return;
      setFlight({ ...f, startedAt: f.startedAt - offset.current });
    };
    const present: ServerToClient['duel:presentation'] = p => {
      if (finished.current || p.duelId !== id || p.seq !== seq.current + 1 || p.seq <= turnSeq) return;
      if (pending.current) { afterPlayback.current.push(() => present(p)); return; }
      submitted.current = true;
      setPresentation(p);
      setTurn(p.side); setActionState('presentation'); setDeadline(0);
      setPlaying(false); setGhost(null);
    };
    const join = () => {
      const token = ++generation;
      s.emit('duel:join', { duelId: id }, (r) => {
        if (generation !== token || finished.current) return;
        const sn = r.snapshot;
        if (!r.ok || !sn) return setErr('Sala no disponible');
        setSnap(sn); setReady(true); setErr('');
        if (sn.seq < seq.current) return;
        offset.current = sn.serverNow - Date.now();
        setPhase(sn.phase);
        if (sn.result) {
          if (sn.seq > seq.current) setScores(sn.scores);
          replay(sn.result); return;
        }
        if (!pending.current) setScores(sn.scores);
        if (sn.presentation) {
          seq.current = sn.seq;
          present(sn.presentation);
          return;
        }
        if (sn.actionState === 'waiting_for_player') {
          if (pending.current) afterPlayback.current.push(() => {
            if (sn.seq >= seq.current) wait(sn.seq, sn.turn, sn.turnDeadline, sn.serverNow);
          });
          else wait(sn.seq, sn.turn, sn.turnDeadline, sn.serverNow);
        }
        else {
          seq.current = sn.seq;
          setTurn(sn.turn); setActionState(sn.actionState); setDeadline(0);
        }
      });
    };
    const disconnected = () => { generation++; setReady(false); setDeadline(0); setGhost(null); };
    const preview: ServerToClient['duel:preview'] = p => {
      if (p.duelId === id && p.seq === seq.current + 1 && !finished.current) {
        setGhost(last => last && last.x === p.x && last.y === p.y && last.tilt === p.tilt && last.angle === p.angle ? last : p);
      }
    };
    const begin: ServerToClient['duel:turn'] = t => {
      if (finished.current || t.duelId !== id || t.seq <= seq.current) return;
      if (t.seq === seq.current + 1 && t.deadline <= currentDeadline) return;
      if (pending.current) { afterPlayback.current.push(() => begin(t)); return; }
      wait(t.seq - 1, t.turn, t.deadline, t.serverNow);
      setPhase(t.phase); setScores(t.scores); setUnlockKey(k => k + 1);
    };
    const lock: ServerToClient['duel:state'] = event => {
      if (finished.current || event.duelId !== id || event.seq !== seq.current + 1) return;
      submitted.current = true;
      setActionState(event.state); setTurn(event.turn); setDeadline(0);
    };
    const done: ServerToClient['duel:end'] = event => {
      if (finished.current || event.duelId !== id || event.seq < seq.current) return;
      if (pending.current) { afterPlayback.current.push(() => done(event)); return; }
      finished.current = true; pending.current = null; setPresentation(undefined);
      setScores(event.scores); setPlaying(false); setDeadline(0); setActionState('match_finished');
      setEnd(event); void refresh();
    };
    const replaced: ServerToClient['duel:replaced'] = event => {
      if (event.duelId !== id) return;
      disconnected(); setErr('La partida está abierta en otra pestaña.');
    };
    const opponent: ServerToClient['duel:opponent'] = event => { if (event.duelId === id) setOpp(event); };
    const error: ServerToClient['error:msg'] = e => {
      if (e.code === 'bad_turn' || e.code === 'resolving') { join(); return; }
      if (e.code !== 'bad_input') return;
      submitted.current = false;
      setErr(e.message); setUnlockKey(k => k + 1);
      clearTimeout(errorTimer); errorTimer = setTimeout(() => setErr(''), 3500);
    };
    s.on('connect', join).on('disconnect', disconnected).on('duel:preview', preview).on('duel:turn', begin)
      .on('duel:state', lock).on('duel:presentation', present).on('duel:flight', startFlight).on('duel:result', replay).on('duel:end', done).on('duel:replaced', replaced).on('duel:opponent', opponent).on('error:msg', error);
    if (s.connected) join();
    return () => {
      generation++;
      clearTimeout(errorTimer);
      s.off('connect', join).off('disconnect', disconnected).off('duel:preview', preview).off('duel:turn', begin)
        .off('duel:state', lock).off('duel:presentation', present).off('duel:flight', startFlight).off('duel:result', replay).off('duel:end', done).off('duel:replaced', replaced).off('duel:opponent', opponent).off('error:msg', error);
    };
  }, [id]);

  const graceDeadline = opp.connected ? 0 : opp.graceUntil ?? 0;
  useEffect(() => {
    if (!deadline && !graceDeadline) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const now = Date.now();
      setNow(now);
      const turnMs = deadline - now, graceMs = graceDeadline - now;
      const turnDelay = turnMs > 0 ? (turnMs % 1000 || 1000) : Infinity;
      const graceDelay = graceMs > 0 ? (graceMs % 1000 || 1000) : Infinity;
      const delay = Math.min(turnDelay, graceDelay);
      if (Number.isFinite(delay)) timer = setTimeout(tick, delay);
    };
    tick();
    return () => clearTimeout(timer);
  }, [deadline, graceDeadline]);

  const next = seq.current + 1;
  const onThrow = useCallback((input: ThrowInput) => {
    const s = getSocket();
    if (!s.connected || submitted.current || finished.current || next !== seq.current + 1 ||
      !ready || actionState !== 'waiting_for_player' || turn !== snap?.you || Date.now() >= deadline) return false;
    submitted.current = true;
    s.emit('duel:throw', { duelId: id, seq: next, input });
    return true;
  }, [id, next, ready, actionState, turn, snap, deadline]);
  const onPreview = useCallback((preview: ThrowPreview) => {
    if (!submitted.current && getSocket().connected) getSocket().volatile.emit('duel:preview', { duelId: id, seq: next, preview });
  }, [id, next]);
  const onCount = useCallback((seqNumber: number, count: number, bonus?: boolean) => {
    const r = pending.current;
    if (!r || r.seq !== seqNumber || seq.current !== seqNumber) return;
    const display: [number, number] = [...r.previousScores];
    display[r.side] = Math.min(r.scores[r.side], display[r.side] + count);
    setScores(bonus ? r.scores : display);
  }, []);
  const onPlaybackEnd = useCallback((s: number) => {
    const p = pending.current;
    if (!p || p.seq !== s || seq.current !== s) return;
    pending.current = null;
    setScores(p.scores); setLastPts({ side: p.side, points: p.points, auto: p.auto });
    setPlaying(false);
    const continuations = afterPlayback.current;
    afterPlayback.current = [];
    continuations.forEach(continuation => continuation());
  }, []);
  const slSide = result ? resultSide : turn;
  const towerCards = snap?.towers?.[(1 - slSide) as 0 | 1];
  const tower = useMemo(() => (towerCards ?? []).map(t => ({ url: t?.imageUrl ?? null, rarity: t?.rarity ?? null, name: t?.name })), [towerCards]);
  const overlay = useMemo(() => presentation && snap &&
    <Faceoff key={presentation.startedAt} presentation={presentation} clockOffset={offset.current} snapshot={snap} />,
  [presentation, snap]);
  const soundButton = useMemo(() => <button type="button" className="pvp-icon-button pvp-sound"
    onClick={() => setMuted(value => !value)} aria-label="Silenciar arena" aria-pressed={muted} title={muted ? 'Activar sonido' : 'Silenciar arena'}>
    <PearlIcon name={muted ? 'mute' : 'sound'} />
  </button>, [muted]);

  if (err && !snap) return <div className="pvp-lobby-message pearl-glass"><p role="alert">{err}</p><button className="pearl-button" onClick={() => nav('/play')}>Volver al lobby</button></div>;
  if (!snap) return <p className="pvp-lobby-message pearl-glass" role="status"><PearlIcon name="orbit" /> Entrando a la sala…</p>;

  const mine = snap.you, myTurn = ready && deadline > now && turn === mine && actionState === 'waiting_for_player' && !end && !playing;
  const waiting = ready && actionState === 'waiting_for_player' && !end && !playing;
  // Tazo del tirador de turno: durante la animación el de quien tiró; fuera de ella, el de a quien le toca (así ves el del rival en su turno).
  // El tirador golpea la torre del rival; los dos ven el principal del tirador y los 5 tazos de la torre que recibe el golpe.
  const slammer = snap.slammers?.[slSide] ?? (slSide === mine ? main.data?.tazos.find((t) => t.isMain) ?? null : null);
  const slammerUrl = slammer?.imageUrl ?? null, slammerRarity = slammer?.rarity ?? null;
  return (
    <div className="duel pvp-match">
      <DuelHud snapshot={snap} scores={scores} active={waiting ? turn : null} ended={!!end}
        pulse={playing && scores[resultSide] !== pending.current?.previousScores[resultSide] ? resultSide : null}
        remainingMs={waiting ? deadline - now : null} />
      <div className="pvp-turn-rail" aria-live="polite">
        {waiting && <p className="pvp-turn-status" data-local={myTurn} key={turn}><PearlIcon name="spark" /> {myTurn ? 'Tu turno' : 'Turno del rival'}</p>}
      </div>
      {phase === 'tiebreak' && <div className="pvp-status-message"><PearlIcon name="arena" /> ¡Desempate 14-14! Gana la mayor tirada</div>}
      {err && <div className="pvp-status-message pvp-status-message--warn" role="alert">{err}</div>}
      {!opp.connected && <div className="pvp-status-message pvp-status-message--warn"><PearlIcon name="clock" /> Rival desconectado · gana por abandono en {Math.max(0, Math.ceil(((opp.graceUntil ?? 0) - now) / 1000))}s</div>}
      <ThrowPanel canThrow={myTurn} turnId={next} unlockKey={unlockKey} flight={flight} result={result} muted={muted} slammerUrl={slammerUrl} slammerRarity={slammerRarity} tower={tower} towerFrame={snap.towerFrames?.[(1 - slSide) as 0 | 1]} ghost={ghost}
        overlay={overlay} textures={ARENA_TEXTURES} onThrow={onThrow} onPreview={onPreview} onCount={onCount} onPlaybackEnd={onPlaybackEnd}
        extra={soundButton} />
      {lastPts && <p className="pvp-last-points"><span>Última tirada · <b>{snap.names[lastPts.side]}</b>{lastPts.auto ? ' · Tiempo agotado' : ''}</span><strong>+{lastPts.points}</strong></p>}
      {end && !playing && (
        <div className="modal pvp-end-shell"><div className="modal-card pearl-glass pvp-end-card" data-win={end.winner === mine} role="dialog" aria-modal="true" aria-labelledby="pvp-end-title">
          <span className="pvp-end-crest" aria-hidden="true"><PearlIcon name={end.winner === mine ? 'medal' : 'orbit'} /></span>
          <h2 id="pvp-end-title">{end.winner === mine ? '¡Ganaste!' : 'Derrota'}</h2>
          <p>{scores[0]} – {scores[1]}{end.reason !== 'score' && ` · ${END_REASON[end.reason]}`}</p>
          {snap.mode === 'bet' && <p>{end.winner === mine ? 'Te quedás con ambos tazos.' : 'Tu tazo apostado pasó al rival.'}</p>}
          <button className="pearl-button" onClick={() => nav('/play')}>Volver al lobby <PearlIcon name="arrow" /></button>
        </div></div>
      )}
    </div>
  );
}
