import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { RARITY_WEIGHTS, type Rarity } from '@aguro/shared';
import { PackOpener } from '../components/PackOpener';
import { PearlIcon, type PearlIconName } from '../components/PearlIcon';
import { useFetch } from '../lib/useFetch';
import { useMe } from '../lib/session';
import './pearl-orbit.css';

type Row = { rank: number; id: string; name: string; avatar: string | null; wins: number };
type Drop = { user: string; rarity: Rarity; name: string; imageUrl: string; at?: string };
type Tier = { tier_no: number; track: 'free' | 'premium'; wins_needed: number; reward_type: 'packs' | 'tazo' | 'cosmetic'; reward_ref: string };
type Pass = { season: { name: string }; wins: number; premium: boolean; tiers: Tier[] };

const RARITY_LABEL: Record<Rarity, string> = {
  common: 'Común', uncommon: 'Poco común', rare: 'Raro', epic: 'Épico', legendary: 'Legendario', mythic: 'Mítico',
};
const BOOSTER = '/brand/pearl-booster.webp';
const PREMIUM = '/brand/pearl-legendary.webp';
const percentage = new Intl.NumberFormat('es-AR', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 });

function SectionHeading({ icon, id, children }: { icon: PearlIconName; id: string; children: ReactNode }) {
  return <header className="pearl-section-heading"><span className="pearl-section-icon"><PearlIcon name={icon} /></span><h2 id={id}>{children}</h2></header>;
}

function EmptyState({ icon, children }: { icon: PearlIconName; children: ReactNode }) {
  return <div className="pearl-empty"><PearlIcon name={icon} /><p>{children}</p></div>;
}

function Hero() {
  const { me } = useMe();
  const premiumFirst = !!me && !me.packs && me.legendaryPacks > 0;
  return (
    <section className="pearl-hero pearl-glass" aria-labelledby="pearl-title">
      <div className="pearl-hero-art" aria-hidden="true">
        <svg className="pearl-hero-orbits" viewBox="0 0 500 370">
          <defs>
            <linearGradient id="pearl-orbit-light" x1="0" y1="0" x2="1" y2="1" gradientUnits="objectBoundingBox">
              <stop stopColor="#B5C9F2" stopOpacity=".1" /><stop offset=".48" stopColor="#F7F1FC" stopOpacity=".85" />
              <stop offset=".78" stopColor="#F2A5D5" stopOpacity=".66" /><stop offset="1" stopColor="#BDA9F4" stopOpacity=".15" />
            </linearGradient>
          </defs>
          <ellipse cx="252" cy="196" rx="219" ry="68" fill="none" stroke="url(#pearl-orbit-light)" transform="rotate(-24 252 196)" />
          <ellipse cx="252" cy="196" rx="230" ry="84" fill="none" stroke="#F7F1FC" strokeOpacity=".22" transform="rotate(-24 252 196)" strokeDasharray="2 6" />
          <circle cx="421" cy="111" r="3" fill="#F7F1FC" /><circle cx="77" cy="254" r="2" fill="#B5C9F2" />
        </svg>
        <img className="pearl-hero-pack pearl-hero-pack--back" src={premiumFirst ? BOOSTER : PREMIUM} alt="" decoding="async" draggable={false} />
        <img className="pearl-hero-pack pearl-hero-pack--front" src={premiumFirst ? PREMIUM : BOOSTER} alt="" fetchPriority="high" draggable={false} />
        <svg className="pearl-hero-orbits pearl-hero-orbits--front" viewBox="0 0 500 370">
          <path d="M65 295c78 34 237-25 344-115" fill="none" stroke="#F2C2ED" strokeWidth="1.25" strokeLinecap="round" />
          <path d="M84 304c68 22 225-35 306-98" fill="none" stroke="#F7F1FC" strokeOpacity=".35" strokeLinecap="round" />
        </svg>
        <PearlIcon className="pearl-hero-star pearl-hero-star--large" name="spark" />
        <PearlIcon className="pearl-hero-star pearl-hero-star--small" name="spark" />
        <PearlIcon className="pearl-hero-star pearl-hero-star--left" name="spark" />
      </div>
      <div className="pearl-hero-copy">
        <div className="pearl-kicker"><PearlIcon name="orbit" /> Colección de tazos</div>
        <h1 id="pearl-title">Tu próximo <span>tazo favorito.</span></h1>
        <p>Abrí boosters y sumá personajes de anime a tu colección.</p>
      </div>
      <div className="pearl-hero-action">
        <PackOpener presentation="pearl" />
        {!me && <small>1 sobre de prueba por invitado</small>}
      </div>
    </section>
  );
}

function ArenaEntry() {
  return (
    <section className="pearl-arena pearl-glass" aria-labelledby="pearl-arena-title">
      <img className="pearl-arena-image" src="/arena/pearl-preview.webp" alt="" decoding="async" />
      <div className="pearl-arena-shade" />
      <div className="pearl-arena-top"><span className="pearl-arena-icon"><PearlIcon name="arena" /></span><span className="pearl-arena-mode">1 vs 1</span></div>
      <div className="pearl-arena-content">
        <h2 id="pearl-arena-title">Arena <span>PvP</span></h2>
        <p>Duelos casuales o con apuesta de tazos.</p>
        <Link className="pearl-button" to="/play">Entrar a la arena <PearlIcon name="external" className="pearl-button-tail" /></Link>
      </div>
    </section>
  );
}

function Leaderboard() {
  const [kind, setKind] = useState<'gold' | 'silver'>('gold');
  const { data, err } = useFetch<{ rows: Row[] }>(`/leaderboard?kind=${kind}`);
  return (
    <section className="pearl-panel pearl-glass" aria-labelledby="pearl-ranking-title">
      <SectionHeading id="pearl-ranking-title" icon="medal">Ranking semanal</SectionHeading>
      <div className="pearl-switch" role="group" aria-label="Modalidad del ranking">
        <button type="button" aria-pressed={kind === 'gold'} onClick={() => setKind('gold')}><PearlIcon name="medal" /> Dorado <small>Apuestas</small></button>
        <button type="button" aria-pressed={kind === 'silver'} onClick={() => setKind('silver')}><PearlIcon name="medal" /> Plateado <small>Casual</small></button>
      </div>
      {data?.rows.length ? (
        <ol className="pearl-ranking pearl-scroll" aria-label="Jugadores ordenados por victorias">
          {data.rows.map(r => <li key={r.id}>
            <span className="pearl-rank-position">{String(r.rank).padStart(2, '0')}</span>
            <span className="pearl-rank-avatar">{r.avatar ? <img src={r.avatar} alt="" loading="lazy" width="32" height="32" /> : r.name.slice(0, 1).toUpperCase()}</span>
            <span className="pearl-list-name">{r.name}</span><b aria-label={`${r.wins} victorias`}>{r.wins}</b>
          </li>)}
        </ol>
      ) : <EmptyState icon="medal">{data ? 'Todavía nadie ganó esta semana.' : err ? 'No se pudo cargar el ranking.' : 'Cargando el ranking…'}</EmptyState>}
    </section>
  );
}

function FeaturedBoosters() {
  return (
    <section className="pearl-panel pearl-glass" aria-labelledby="pearl-boosters-title">
      <SectionHeading id="pearl-boosters-title" icon="pack">Boosters destacados</SectionHeading>
      <div className="pearl-boosters">
        <article className="pearl-booster pearl-booster--normal">
          <div className="pearl-booster-copy"><h3>Booster clásico</h3><small>5 tazos por sobre</small></div>
          <img src={BOOSTER} alt="" loading="lazy" decoding="async" />
        </article>
        <article className="pearl-booster pearl-booster--premium">
          <div className="pearl-booster-copy"><h3>Booster premium</h3><small>Legendario o mítico garantizado</small></div>
          <img src={PREMIUM} alt="" loading="lazy" decoding="async" />
        </article>
      </div>
      <p className="pearl-odds">Por tazo clásico <span><PearlIcon name="spark" />{percentage.format(RARITY_WEIGHTS.legendary / 100)} legendario</span><span><PearlIcon name="spark" />{percentage.format(RARITY_WEIGHTS.mythic / 100)} mítico</span></p>
    </section>
  );
}

// Brasas / destellos que suben y se desvanecen (posiciones y tiempos fijos para no cambiar entre renders).
const EMBERS = Array.from({ length: 26 }, (_, i) => {
  const r = (n: number) => { const x = Math.sin(i * 12.9898 + n * 78.233) * 43758.5453; return x - Math.floor(x); };
  return { left: 4 + r(1) * 92, size: 2 + r(2) * 4.5, dur: 5 + r(3) * 5, delay: -r(4) * 10, drift: (r(5) - 0.5) * 70, rise: 240 + r(6) * 240, spark: r(7) > 0.6 };
});
const RARITY_RANK: Record<string, number> = { mythic: 3, legendary: 2, epic: 1 };

/** Highlight de los mejores pulls: uno central con sunburst (sin card) y los siguientes debajo; rota como un carrusel. */
function FeaturedPulls() {
  const { data, err } = useFetch<{ drops: Drop[] }>('/feed/drops');
  const pulls = data?.drops.map((d, i) => ({ d, i })).sort((a, b) => (RARITY_RANK[b.d.rarity] ?? 0) - (RARITY_RANK[a.d.rarity] ?? 0) || a.i - b.i).slice(0, 6).map(x => x.d) ?? [];
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const count = pulls.length;
  useEffect(() => {
    if (count < 2 || paused || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => setIndex(i => (i + 1) % count), 4500);
    return () => window.clearInterval(timer);
  }, [count, paused]);
  const main = pulls[index % Math.max(count, 1)];
  const next = count ? Array.from({ length: count - 1 }, (_, k) => (index + 1 + k) % count) : [];
  return (
    <section className="pearl-pulls" aria-labelledby="pearl-pulls-title" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
      {main && <div className={`pearl-embers pearl-pull--${main.rarity}`} aria-hidden="true">
        {EMBERS.map((e, i) => <i key={i} className={e.spark ? 'is-spark' : undefined} style={{ left: `${e.left}%`, width: e.size, height: e.size, animationDuration: `${e.dur}s`, animationDelay: `${e.delay}s`, '--drift': `${e.drift}px`, '--rise': `${e.rise}px` } as CSSProperties} />)}
      </div>}
      <h2 id="pearl-pulls-title" className="pearl-pulls-title"><PearlIcon name="spark" /> Pulls destacados</h2>
      {main ? <>
        <div className={`pearl-pull-main pearl-pull--${main.rarity}`} aria-live="polite">
          <div className="pearl-pull-stage" key={`${index}-${main.name}`}>
            <span className="pearl-pull-sun" aria-hidden="true" />
            <span className="pearl-pull-portrait"><img src={main.imageUrl} alt="" decoding="async" width="260" height="260" /></span>
            <span className="pearl-pull-rarity">{RARITY_LABEL[main.rarity] ?? main.rarity}</span>
            <b className="pearl-pull-name">{main.name}</b>
            <small>Conseguido por {main.user}</small>
          </div>
        </div>
        {next.length > 0 && <ul className="pearl-pull-queue" aria-label="Siguientes pulls">
          {next.map(i => { const p = pulls[i]!; return <li key={`${i}-${p.name}`}>
            <button type="button" className={`pearl-pull-thumb pearl-pull--${p.rarity}`} onClick={() => setIndex(i)} aria-label={`Ver ${p.name}, ${RARITY_LABEL[p.rarity] ?? p.rarity}`}>
              <span className="pearl-pull-thumb-img"><img src={p.imageUrl} alt="" loading="lazy" decoding="async" width="64" height="64" /></span>
              <span className="pearl-pull-thumb-name">{p.name}</span>
            </button>
          </li>; })}
        </ul>}
      </> : <EmptyState icon="spark">{data ? 'Todavía no hay pulls destacados.' : err ? 'No se pudieron cargar los pulls.' : 'Cargando los pulls…'}</EmptyState>}
    </section>
  );
}

function RecentDrops() {
  const { data, err } = useFetch<{ drops: Drop[] }>('/feed/drops');
  return (
    <section className="pearl-panel pearl-glass" aria-labelledby="pearl-drops-title">
      <SectionHeading id="pearl-drops-title" icon="spark">Drops de la comunidad</SectionHeading>
      {data?.drops.length ? (
        <ul className="pearl-drops pearl-scroll">
          {data.drops.map((drop, index) => <li className={`pearl-drop pearl-drop--${drop.rarity}`} key={`${drop.at ?? ''}-${index}`}>
            <span className="pearl-drop-portrait"><img src={drop.imageUrl} alt="" loading="lazy" decoding="async" width="42" height="42" /></span>
            <div className="pearl-drop-copy"><b>{drop.name}</b><small>Conseguido por {drop.user}</small></div>
            <span className="pearl-rarity"><PearlIcon name="spark" />{RARITY_LABEL[drop.rarity] ?? drop.rarity}</span>
          </li>)}
        </ul>
      ) : <EmptyState icon="spark">{data ? 'Todavía no hay drops épicos o superiores.' : err ? 'No se pudieron cargar los drops.' : 'Cargando los drops…'}</EmptyState>}
    </section>
  );
}

function rewardLabel(tier: Tier) {
  if (tier.reward_type === 'packs') return Number(tier.reward_ref) === 1 ? '1 sobre' : `${tier.reward_ref} sobres`;
  return tier.reward_type === 'tazo' ? 'Tazo de colección' : 'Cosmético exclusivo';
}

function BattlePass() {
  const { data, err } = useFetch<{ pass: Pass | null }>('/pass');
  const pass = data?.pass;
  const next = pass?.tiers.find(t => t.track === 'free' && t.wins_needed > pass.wins);
  const level = next?.tier_no ?? pass?.tiers.at(-1)?.tier_no;
  const rewards = pass?.tiers.filter(t => t.tier_no === level);
  const goal = next?.wins_needed ?? (pass ? Math.max(pass.wins, 1) : 1);
  const progress = pass ? next ? Math.min(1, pass.wins / goal) : 1 : 0;
  return (
    <section className="pearl-panel pearl-pass pearl-glass" aria-labelledby="pearl-pass-title">
      <SectionHeading id="pearl-pass-title" icon="pass">Pase de batalla</SectionHeading>
      {pass ? <>
        <div className="pearl-pass-summary">
          <strong>{pass.season.name}</strong>
          <span><PearlIcon name={pass.premium ? 'spark' : 'lock'} />{pass.premium ? 'Premium activo' : 'Premium bloqueado'}</span>
        </div>
        <div className="pearl-progress" role="progressbar" aria-label="Progreso del pase de batalla" aria-valuenow={Math.round(progress * 100)}>
          <span style={{ '--pearl-progress': progress } as CSSProperties} />
        </div>
        <div className="pearl-pass-stats">
          <span><b className="pearl-value" key={pass.wins}>{pass.wins}</b> victorias</span>
          <span>{next ? `Faltan ${next.wins_needed - pass.wins} para el próximo hito` : 'Pase completo'}</span>
        </div>
        {!!rewards?.length && <ul className="pearl-rewards">
          {rewards.map(tier => <li key={tier.track}><PearlIcon name={tier.reward_type === 'packs' ? 'pack' : tier.reward_type === 'tazo' ? 'orbit' : 'spark'} />
            <span><small>{tier.track === 'free' ? 'Gratis' : 'Premium'}</small><b>{rewardLabel(tier)}</b></span></li>)}
        </ul>}
      </> : <EmptyState icon="pass">{data ? 'No hay temporada activa.' : err ? 'No se pudo cargar el pase.' : 'Cargando el pase…'}</EmptyState>}
      <Link className="pearl-button pearl-button--compact" to="/store">Ver pase <PearlIcon name="arrow" className="pearl-button-tail" /></Link>
    </section>
  );
}

export default function Home() {
  return (
    <div className="pearl-lobby">
      <Hero />
      <ArenaEntry />
      <FeaturedPulls />
      <FeaturedBoosters />
      <Leaderboard />
      <RecentDrops />
      <BattlePass />
    </div>
  );
}
