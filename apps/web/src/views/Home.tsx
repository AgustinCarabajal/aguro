import { useState } from 'react';
import { Link } from 'react-router-dom';
import { PackOpener } from '../components/PackOpener';
import { useFetch } from '../lib/useFetch';
import { useMe } from '../lib/session';

type Row = { rank: number; id: string; name: string; avatar: string | null; wins: number };

function Leaderboard() {
  const [kind, setKind] = useState<'gold' | 'silver'>('gold');
  const { data } = useFetch<{ rows: Row[] }>(`/leaderboard?kind=${kind}`);
  return (
    <section className={`card board ${kind}`}>
      <div className="tabs">
        <button className={kind === 'gold' ? 'on gold' : ''} onClick={() => setKind('gold')}>🏆 Dorado · apuestas</button>
        <button className={kind === 'silver' ? 'on silver' : ''} onClick={() => setKind('silver')}>🥈 Plateado · casual</button>
      </div>
      <h3>Top de la semana por wins</h3>
      <ol>{data?.rows.map((r) => <li key={r.id}><span className="pos">#{r.rank}</span>{r.avatar && <img src={r.avatar} alt="" />}<span>{r.name}</span><b>{r.wins}</b></li>)}</ol>
      {data && !data.rows.length && <p className="muted">Todavía nadie ganó esta semana.</p>}
    </section>
  );
}

const RLABEL: Record<string, string> = { common: 'Común', uncommon: 'Poco común', rare: 'Raro', epic: 'Épico', legendary: 'Legendario', mythic: 'Mítico' };

export default function Home() {
  const { me } = useMe();
  const drops = useFetch<{ drops: { user: string; rarity: string; name: string; imageUrl: string }[] }>('/feed/drops');
  const pass = useFetch<{ pass: { season: { name: string; endsAt: string }; wins: number; premium: boolean; tiers: any[] } | null }>('/pass');
  const p = pass.data?.pass;
  const next = p?.tiers.filter((t) => t.track === 'free' && t.wins_needed > p.wins)[0];
  return (
    <div className="grid home">
      <section className="hero card">
        <img className="hero-logo" src="/brand/logo.png" alt="Aguro" />
        <p>Tazos de anime. Duelos 1v1. Apostá y ganá el tazo de tu rival.</p>
        <div className="row wrap"><PackOpener /><Link className="btn alt" to="/play">Jugar ahora</Link></div>
        {!me && <p className="muted">Invitado: 1 sobre de prueba. PvP y lobbies requieren Discord.</p>}
      </section>
      <Leaderboard />
      <section className="card">
        <h3>Boosters destacados</h3>
        <div className="row wrap">
          {[['legendary', 'Drops legendarios', '1.8% por tazo'], ['mythic', 'Drops míticos', '0.2% por tazo']].map(([r, t, d]) => (
            <div key={r} className={`booster r-${r}`}><span data-tilt className="tilt-pack"><img src={r === 'legendary' ? '/brand/legendary-closed.png' : '/brand/booster.png'} alt="Booster Pack" draggable={false} /></span><b>{t}</b><small>{d}</small></div>
          ))}
        </div>
      </section>
      <section className="card">
        <h3>Drops recientes de la comunidad</h3>
        <ul className="feed">{drops.data?.drops.map((d, i) => <li key={i} className={`r-${d.rarity}`}><img src={d.imageUrl} alt="" /><span><b>{d.user}</b> sacó <b>{d.name}</b></span><span className={`rank-pill r-${d.rarity}`}>{RLABEL[d.rarity] ?? d.rarity}</span></li>)}</ul>
        {drops.data && !drops.data.drops.length && <p className="muted">Sin drops épicos+ todavía.</p>}
      </section>
      <section className="card pass-banner">
        {p ? <>
          <h3>Pase de Batalla · {p.season.name}</h3>
          <div className="bar"><i style={{ width: `${Math.min(100, next ? (p.wins / next.wins_needed) * 100 : 100)}%` }} /></div>
          <p>{p.wins} wins {next ? `· próximo hito en ${next.wins_needed - p.wins}` : '· ¡track completo!'} · {p.premium ? '⭐ Premium activo' : 'Track premium bloqueado'}</p>
          <Link className="btn" to="/store">Ver pase</Link>
        </> : <><h3>Pase de Batalla</h3><p className="muted">No hay temporada activa.</p></>}
      </section>
    </div>
  );
}
