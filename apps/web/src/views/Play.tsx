import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { BetCard, TazoView } from '@aguro/shared';
import { api, ApiError } from '../lib/api';
import { getSocket } from '../lib/socket';
import { useMe } from '../lib/session';
import { useFetch } from '../lib/useFetch';
import { TazoCard } from '../components/TazoCard';
import { PearlIcon } from '../components/PearlIcon';
import { PearlEmpty, PearlMeter, PearlPageTitle, PearlSectionTitle } from '../components/PearlUI';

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
  const unlocked = (me?.casualCompleted ?? 0) >= 10;
  const free = mine.data?.tazos.filter((t) => !t.isMain && !t.locked) ?? [];
  const wrap = async (fn: () => Promise<unknown>) => { setMsg(''); try { await fn(); mine.reload(); } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Error'); } };

  return (
    <div className="pearl-section-page">
      <PearlPageTitle title="Jugar"><p>Duelos de tazos 1 vs 1</p></PearlPageTitle>
      <div className="pearl-game-modes">
        <section className="pearl-mode pearl-mode--casual pearl-glass" aria-labelledby="pearl-casual-title">
          <div className="pearl-mode-art" aria-hidden="true"><PearlIcon name="casual" /></div>
          <div className="pearl-mode-copy">
            <p className="pearl-mode-medal"><PearlIcon name="medal" /> Trofeos plateados</p>
            <h2 id="pearl-casual-title">Casual</h2>
            <p>Jugá sin límite y sin apostar tazos. Cada victoria suma trofeos plateados.</p>
            {me && <small className="pearl-mode-count"><b className="pearl-value" key={me.casualCompleted}>{me.casualCompleted}</b> partidas completas</small>}
          </div>
          {me ? <button className="pearl-button pearl-mode-action" type="button" onClick={() => { const s = getSocket(); queued ? s.emit('casual:leave') : s.emit('casual:queue'); setQueued(!queued); }}>
            {queued ? 'Buscando rival… (cancelar)' : 'Buscar partida casual'} <PearlIcon name={queued ? 'clock' : 'arrow'} />
          </button> : <a className="pearl-button pearl-mode-action" href="/api/auth/discord"><PearlIcon name="discord" /> Entrar con Discord</a>}
        </section>
        <section className="pearl-mode pearl-mode--bet pearl-glass" aria-labelledby="pearl-bet-title">
          <div className="pearl-mode-art" aria-hidden="true"><PearlIcon name="bet" /></div>
          <div className="pearl-mode-copy">
            <p className="pearl-mode-medal"><PearlIcon name="medal" /> Trofeos dorados</p>
            <h2 id="pearl-bet-title">Apuestas</h2>
            <p>Apostá un tazo de la misma rareza. Quien gana se queda con ambos.</p>
          </div>
          {me ? <button className="pearl-button pearl-mode-action" type="button" disabled={!unlocked || !free.length} onClick={() => setPicker({ mode: 'post' })}>
            Publicar apuesta <PearlIcon name={unlocked ? 'arrow' : 'lock'} />
          </button> : <p className="pearl-mode-note"><PearlIcon name="lock" /> Requiere iniciar sesión</p>}
        </section>
      </div>
      {me ? <>
        {!unlocked && <section className="pearl-panel pearl-glass pearl-unlock" aria-labelledby="pearl-unlock-title">
          <PearlSectionTitle id="pearl-unlock-title" icon="lock">Desbloqueá Apuestas</PearlSectionTitle>
          <div className="pearl-unlock-progress">
            <p>Completá 10 partidas casuales</p>
            <PearlMeter label="Partidas casuales para desbloquear apuestas" value={me.casualCompleted} max={10} />
            <b className="pearl-value" key={me.casualCompleted}>{me.casualCompleted}/10</b>
          </div>
        </section>}
        <section className="pearl-panel pearl-glass pearl-bet-board" aria-labelledby="pearl-bet-board-title">
          <div className="pearl-section-between">
            <PearlSectionTitle id="pearl-bet-board-title" icon="bet">Apuestas abiertas</PearlSectionTitle>
            <span className="pearl-section-stat"><b className="pearl-value" key={bets.length}>{bets.length}</b> disponibles</span>
          </div>
          {msg && <p className="pearl-message" role="alert">{msg}</p>}
          {unlocked && mine.data && !free.length && <p className="pearl-section-note">Para publicar una apuesta necesitás un tazo libre que no sea tu principal.</p>}
          {bets.length > 0 ? <div className="pearl-bet-grid">
          {bets.map((b) => (
            <article key={b.id} className="pearl-bet-entry">
              <div className="pearl-bet-owner"><span className="pearl-rank-avatar">{b.owner.avatar ? <img src={b.owner.avatar} alt="" loading="lazy" /> : b.owner.name.slice(0, 1).toUpperCase()}</span><b>{b.owner.name}</b><small title="Trofeos dorados"><PearlIcon name="medal" /> {b.owner.goldTrophies}</small></div>
              <TazoCard t={b.tazo} size={96} pearl />
              {b.owner.id === me.id
                ? <button className="pearl-button pearl-button--compact" onClick={() => wrap(() => api(`/bets/${b.id}`, { method: 'DELETE' }))}>Retirar</button>
                : <button className="pearl-button pearl-button--compact pearl-button--solid" disabled={!unlocked} onClick={() => setPicker({ mode: 'accept', bet: b })}>Aceptar</button>}
            </article>
          ))}
          </div> : <PearlEmpty icon="arena">No hay apuestas abiertas.</PearlEmpty>}
        </section>
      </> : <p className="pearl-section-note">Los duelos y las apuestas requieren una cuenta de Discord. Como invitado podés abrir un sobre de prueba en Inicio.</p>}

      {me && picker && (
        <div className="modal" onClick={() => setPicker(null)}><div className="modal-card pearl-glass pearl-dialog" role="dialog" aria-modal="true" aria-labelledby="pearl-picker-title" onClick={(e) => e.stopPropagation()}>
          <h3 id="pearl-picker-title">{picker.mode === 'post' ? 'Elegí el tazo a apostar' : 'Elegí un tazo de la misma rareza'}</h3>
          <div className="row wrap center">
            {(picker.mode === 'accept' ? free.filter((t) => t.rarity === picker.bet.tazo.rarity) : free).map((t) => (
              <TazoCard key={t.id} t={t} pearl onClick={() => wrap(async () => {
                if (picker.mode === 'post') await api('/bets', { body: { tazoId: t.id } });
                else await api(`/bets/${picker.bet.id}/accept`, { body: { tazoId: t.id } });
                setPicker(null);
              })} />
            ))}
          </div>
          {picker.mode === 'accept' && !free.some((t) => t.rarity === picker.bet.tazo.rarity) && <p className="err">No tenés un tazo libre de ese rango.</p>}
          <button className="pearl-button pearl-button--compact" type="button" onClick={() => setPicker(null)}>Cerrar</button>
        </div></div>
      )}

      {me && pending && <PendingModal p={pending} onClose={() => setPending(null)} />}
    </div>
  );
}

/** Revisión final: ambos ven rival, trofeos, tazo propio y rival antes de confirmar. */
function PendingModal({ p, onClose }: { p: Pending; onClose: () => void }) {
  const [left, setLeft] = useState(Math.max(0, Math.ceil((p.deadline - Date.now()) / 1000))), [sent, setSent] = useState(false);
  useEffect(() => { const i = setInterval(() => setLeft(Math.max(0, Math.ceil((p.deadline - Date.now()) / 1000))), 250); return () => clearInterval(i); }, [p.deadline]);
  const s = getSocket();
  return (
    <div className="modal"><div className="modal-card pearl-glass pearl-dialog" role="dialog" aria-modal="true" aria-label="Revisión final">
      <h3>Revisión final · {left}s</h3>
      <p className="pearl-mode-medal">Rival: <b>{p.opponent.name}</b> <PearlIcon name="medal" /> {p.opponent.trophies}</p>
      <div className="row center">
        {p.yours && <div><small>Tu tazo</small><TazoCard t={p.yours} pearl /></div>}<span className="vs">VS</span>{p.theirs && <div><small>Tazo rival</small><TazoCard t={p.theirs} pearl /></div>}
      </div>
      <p className="muted">El ganador se queda con ambos tazos.</p>
      <div className="row center">
        <button className="pearl-button pearl-button--solid" disabled={sent} onClick={() => { setSent(true); s.emit('duel:confirm', { duelId: p.duelId }); }}>{sent ? 'Esperando al rival…' : 'Confirmar'}</button>
        <button className="pearl-button" onClick={() => { s.emit('duel:decline', { duelId: p.duelId }); onClose(); }}>Rechazar</button>
      </div>
    </div></div>
  );
}
