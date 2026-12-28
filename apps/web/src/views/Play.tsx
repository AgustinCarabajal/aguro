import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { BetCard, TazoView } from '@aguro/shared';
import { api, ApiError } from '../lib/api';
import { getSocket } from '../lib/socket';
import { useMe } from '../lib/session';
import { useFetch } from '../lib/useFetch';
import { TazoCard } from '../components/TazoCard';

type Pending = { duelId: string; deadline: number; opponent: { name: string; trophies: number }; yours: TazoView | null; theirs: TazoView | null };
type Mine = { tazos: (TazoView & { isMain: boolean; locked: boolean })[] };

export default function Play() {
  const { me, loading } = useMe(), nav = useNavigate();
  const [bets, setBets] = useState<BetCard[]>([]), [queued, setQueued] = useState(false), [pending, setPending] = useState<Pending | null>(null);
  const [picker, setPicker] = useState<{ mode: 'post' } | { mode: 'accept'; bet: BetCard } | null>(null), [msg, setMsg] = useState('');
  const mine = useFetch<Mine>(me ? '/collection' : null);

  useEffect(() => {
    if (!me) return;
    const s = getSocket();
    s.emit('lobby:watch');
    s.on('bets:update', (p) => setBets(p.open));
    s.on('duel:pending', setPending);
    s.on('duel:room', ({ duelId }) => nav(`/duel/${duelId}`));
    s.on('duel:cancelled', (p) => { setPending(null); setMsg(`Duelo cancelado (${p.reason})`); mine.reload(); });
    s.on('error:msg', (e) => setMsg(e.message));
    return () => { s.emit('casual:leave'); s.off('bets:update'); s.off('duel:pending'); s.off('duel:room'); s.off('duel:cancelled'); s.off('error:msg'); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.id]);

  if (loading) return null;
  if (!me) return <div className="card"><h2>Jugar</h2><p>PvP, lobbies y apuestas requieren cuenta. Como invitado solo podés abrir 1 sobre demo.</p><a className="btn" href="/api/auth/discord">Entrar con Discord</a></div>;

  const unlocked = me.casualCompleted >= 10;
  const free = mine.data?.tazos.filter((t) => !t.isMain && !t.locked) ?? [];
  const wrap = async (fn: () => Promise<unknown>) => { setMsg(''); try { await fn(); mine.reload(); } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Error'); } };

  return (
    <div className="grid play">
      <section className="card">
        <h2>PvP casual</h2>
        <p>Sin apuesta, ilimitado. Suma 🥈 trofeos plateados. Completadas: <b>{me.casualCompleted}</b>/10 para desbloquear apuestas.</p>
        <button className="btn big" onClick={() => { const s = getSocket(); queued ? s.emit('casual:leave') : s.emit('casual:queue'); setQueued(!queued); }}>{queued ? 'Buscando rival… (cancelar)' : 'Buscar partida casual'}</button>
      </section>

      <section className="card">
        <div className="row between"><h2>Apuestas</h2>
          <button className="btn" disabled={!unlocked || !free.length} onClick={() => setPicker({ mode: 'post' })} title={unlocked ? '' : 'Necesitás 10 partidas casuales'}>Publicar apuesta</button></div>
        {!unlocked && <p className="muted">🔒 Desbloqueás las apuestas con 10 partidas casuales completas ({me.casualCompleted}/10).</p>}
        {msg && <p className="err">{msg}</p>}
        <div className="bets">
          {bets.map((b) => (
            <article key={b.id} className="bet">
              <div className="who">{b.owner.avatar && <img src={b.owner.avatar} alt="" />}<b>{b.owner.name}</b><small>🏆 {b.owner.goldTrophies}</small></div>
              <TazoCard t={b.tazo} size={96} />
              {b.owner.id === me.id
                ? <button className="btn alt" onClick={() => wrap(() => api(`/bets/${b.id}`, { method: 'DELETE' }))}>Retirar</button>
                : <button className="btn" disabled={!unlocked} onClick={() => setPicker({ mode: 'accept', bet: b })}>Aceptar</button>}
            </article>
          ))}
          {!bets.length && <p className="muted">No hay apuestas abiertas.</p>}
        </div>
      </section>

      {picker && (
        <div className="modal" onClick={() => setPicker(null)}><div className="modal-card" onClick={(e) => e.stopPropagation()}>
          <h3>{picker.mode === 'post' ? 'Elegí el tazo a apostar' : `Apostá un tazo ${picker.bet.tazo.rarity} para aceptar`}</h3>
          <div className="row wrap center">
            {(picker.mode === 'accept' ? free.filter((t) => t.rarity === picker.bet.tazo.rarity) : free).map((t) => (
              <TazoCard key={t.id} t={t} onClick={() => wrap(async () => {
                if (picker.mode === 'post') await api('/bets', { body: { tazoId: t.id } });
                else await api(`/bets/${picker.bet.id}/accept`, { body: { tazoId: t.id } });
                setPicker(null);
              })} />
            ))}
          </div>
          {picker.mode === 'accept' && !free.some((t) => t.rarity === picker.bet.tazo.rarity) && <p className="err">No tenés un tazo libre de ese rango.</p>}
        </div></div>
      )}

      {pending && <PendingModal p={pending} onClose={() => setPending(null)} />}
    </div>
  );
}

/** Revisión final: ambos ven rival, trofeos, tazo propio y rival antes de confirmar. */
function PendingModal({ p, onClose }: { p: Pending; onClose: () => void }) {
  const [left, setLeft] = useState(Math.max(0, Math.ceil((p.deadline - Date.now()) / 1000))), [sent, setSent] = useState(false);
  useEffect(() => { const i = setInterval(() => setLeft(Math.max(0, Math.ceil((p.deadline - Date.now()) / 1000))), 250); return () => clearInterval(i); }, [p.deadline]);
  const s = getSocket();
  return (
    <div className="modal"><div className="modal-card">
      <h3>Revisión final · {left}s</h3>
      <p>Rival: <b>{p.opponent.name}</b> · 🏆 {p.opponent.trophies}</p>
      <div className="row center">
        {p.yours && <div><small>Tu tazo</small><TazoCard t={p.yours} /></div>}<span className="vs">VS</span>{p.theirs && <div><small>Tazo rival</small><TazoCard t={p.theirs} /></div>}
      </div>
      <p className="muted">El ganador se queda con ambos tazos.</p>
      <div className="row center">
        <button className="btn" disabled={sent} onClick={() => { setSent(true); s.emit('duel:confirm', { duelId: p.duelId }); }}>{sent ? 'Esperando al rival…' : 'Confirmar'}</button>
        <button className="btn alt" onClick={() => { s.emit('duel:decline', { duelId: p.duelId }); onClose(); }}>Rechazar</button>
      </div>
    </div></div>
  );
}
