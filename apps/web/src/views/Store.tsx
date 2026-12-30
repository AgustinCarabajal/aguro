import { useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { useMe } from '../lib/session';
import { useFetch } from '../lib/useFetch';
import { PearlIcon, type PearlIconName } from '../components/PearlIcon';
import { PearlEmpty, PearlMeter, PearlPageTitle, PearlSectionTitle } from '../components/PearlUI';

type Item = { id: string; kind: string; name: string; price_cents: number; payload?: { imageUrl?: string } };
type Track = 'free' | 'premium';
type Tier = { tier_no: number; track: Track; wins_needed: number; reward_type: string; reward_ref: string };
type Pass = { season: { name: string; endsAt: string }; wins: number; premium: boolean; claimed: string[]; tiers: Tier[] };
type CatalogTazo = { id: string; name: string; image: string };

const TRACKS = { free: 'Free', premium: 'Premium' } as const;
const PACK_ART = '/brand/pearl-booster.webp';
const PRODUCTS: Record<string, { label: string; icon: PearlIconName; art?: string; theme: string }> = {
  pack_bundle: { label: 'Paquete de sobres', icon: 'pack', art: PACK_ART, theme: 'packs' },
  profile_bg: { label: 'Fondo de perfil', icon: 'backdrop', theme: 'sakura' },
  subscription: { label: 'Suscripción del pase', icon: 'pass', art: '/brand/icon.png', theme: 'pass' },
  tazo_frame: { label: 'Marco para tazos', icon: 'frame', theme: 'frame' },
};

function Reward({ tier, pass, names, tazo, claim }: {
  tier: Tier; pass: Pass; names: Map<string, string>; tazo?: CatalogTazo; claim: (tier: Tier) => void;
}) {
  const done = pass.claimed.includes(`${tier.tier_no}:${tier.track}`);
  const entitled = tier.track === 'free' || pass.premium;
  const available = pass.wins >= tier.wins_needed && entitled;
  const status = done ? 'claimed' : available ? 'available' : 'locked';
  const packs = tier.reward_type === 'packs';
  const title = packs ? Number(tier.reward_ref) === 1 ? '1 sobre' : `${tier.reward_ref} sobres`
    : tier.reward_type === 'tazo' ? tazo?.name ?? 'Tazo de colección' : names.get(tier.reward_ref) ?? 'Cosmético';
  return (
    <div className={`pearl-reward-card pearl-reward-card--${tier.track} is-${status}`}>
      <div className="pearl-reward-visual" aria-hidden="true">
        {packs ? <img src={PACK_ART} alt="" loading="lazy" />
          : tazo ? <img className="pearl-reward-tazo" src={tazo.image} alt="" loading="lazy" decoding="async" />
          : <PearlIcon name={tier.reward_type === 'tazo' ? 'orbit' : 'frame'} />}
      </div>
      <div className="pearl-reward-content">
        <span className="pearl-track-label">{TRACKS[tier.track]}{tier.track === 'premium' && <PearlIcon name="spark" />}</span>
        <strong>{title}</strong>
        {done ? <span className="pearl-reward-state"><PearlIcon name="check" /> Reclamada</span>
          : available ? <span className="pearl-reward-state"><PearlIcon name="spark" /> Disponible</span>
          : <span className="pearl-reward-state"><PearlIcon name="lock" /> {entitled ? `Requiere ${tier.wins_needed} victorias` : 'Requiere Premium'}</span>}
      </div>
      {status === 'available' && <button className="pearl-button pearl-button--compact" type="button" onClick={() => claim(tier)}>Reclamar</button>}
    </div>
  );
}

function PassRoute({ pass, names, claim }: { pass: Pass; names: Map<string, string>; claim: (tier: Tier) => void }) {
  const [catalog, setCatalog] = useState(() => new Map<string, CatalogTazo>());
  const hasTazoRewards = pass.tiers.some(tier => tier.reward_type === 'tazo');
  useEffect(() => {
    if (!hasTazoRewards) return;
    const request = new AbortController();
    void fetch('/tazos/catalog.json', { signal: request.signal }).then(async response => {
      if (!response.ok) return;
      const tazos = await response.json() as CatalogTazo[];
      if (Array.isArray(tazos) && !request.signal.aborted) setCatalog(new Map(tazos.map(tazo => [tazo.id, tazo])));
    }).catch(() => {});
    return () => request.abort();
  }, [hasTazoRewards]);
  const milestones = [...new Set(pass.tiers.map(t => t.tier_no))];
  const goal = Math.max(1, ...pass.tiers.map(t => t.wins_needed));
  return (
    <>
      <div className="pearl-pass-overview">
        <div className="pearl-pass-heading"><h3>{pass.season.name}</h3><span className="pearl-section-stat"><PearlIcon name={pass.premium ? 'spark' : 'lock'} />{pass.premium ? 'Premium activo' : 'Premium bloqueado'}</span></div>
        <PearlMeter label="Victorias en la temporada" value={pass.wins} max={goal} />
        <div className="pearl-pass-stats"><span><b className="pearl-value" key={pass.wins}>{pass.wins}</b> victorias</span><span>{goal} para completar el pase</span></div>
      </div>
      <ol className="pearl-milestones">
        {milestones.map(level => {
          const tiers = pass.tiers.filter(t => t.tier_no === level);
          const reached = pass.wins >= tiers[0]!.wins_needed;
          return <li key={level} className={reached ? 'is-reached' : undefined}>
            <div className="pearl-milestone-target">
              <span className="pearl-milestone-node"><PearlIcon name={reached ? 'check' : 'spark'} /></span>
              <div><b>Hito {level}</b><span>{tiers[0]!.wins_needed} victorias</span></div>
            </div>
            {(['free', 'premium'] as const).map(track => {
              const tier = tiers.find(t => t.track === track);
              return tier ? <Reward key={track} tier={tier} pass={pass} names={names} tazo={tier.reward_type === 'tazo' ? catalog.get(tier.reward_ref) : undefined} claim={claim} />
                : <div key={track} className="pearl-reward-card pearl-reward-card--missing"><span className="pearl-track-label">{TRACKS[track]}</span><small>Sin recompensa</small></div>;
            })}
          </li>;
        })}
      </ol>
      {!pass.premium && <p className="pearl-section-note">Con Aguro Pass podés reclamar las recompensas Premium de los hitos que ya alcanzaste.</p>}
    </>
  );
}

export default function Store() {
  const { me, refresh } = useMe();
  const store = useFetch<{ items: Item[]; owned: string[] }>('/store');
  const pass = useFetch<{ pass: Pass | null }>('/pass');
  const [msg, setMsg] = useState('');
  const claim = async (t: Tier) => { try { await api('/pass/claim', { body: { tier: t.tier_no, track: t.track } }); pass.reload(); void refresh(); } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Error'); } };
  const items = store.data?.items ?? [];
  const names = new Map(items.map(item => [item.id, item.name]));
  return (
    <div className="pearl-section-page">
      <PearlPageTitle title="Tienda y pase" />
      <section className="pearl-panel pearl-glass pearl-pass-route" aria-labelledby="pearl-pass-route-title">
        <PearlSectionTitle id="pearl-pass-route-title" icon="pass">Pase de batalla</PearlSectionTitle>
        {msg && <p className="pearl-message" role="alert">{msg}</p>}
        {pass.data?.pass ? <PassRoute pass={pass.data.pass} names={names} claim={claim} />
          : <PearlEmpty icon="pass">{pass.data ? 'Sin temporada activa.' : pass.err ? 'No se pudo cargar el pase.' : 'Cargando pase…'}</PearlEmpty>}
      </section>
      <section className="pearl-panel pearl-glass pearl-store" aria-labelledby="pearl-store-title">
        <PearlSectionTitle id="pearl-store-title" icon="pack">Tienda</PearlSectionTitle>
        <p className="pearl-section-note">Los cosméticos decoran tus tazos sin cambiar su rareza.</p>
        {items.length ? <div className="pearl-product-grid">{items.map(item => {
          const details = PRODUCTS[item.kind] ?? { label: 'Artículo de tienda', icon: 'spark', theme: 'other' };
          const art = item.payload?.imageUrl ?? details.art;
          const owned = store.data!.owned.includes(item.id);
          return <article key={item.id} className={`pearl-product pearl-product--${details.theme}`}>
            <div className="pearl-product-art">{art ? <img src={art} alt="" loading="lazy" decoding="async" /> : <PearlIcon name={details.icon} />}</div>
            <div className="pearl-product-copy">
              <small>{details.label}</small><h3>{item.name}</h3><span className="pearl-price">${(item.price_cents / 100).toFixed(2)}</span>
              {owned ? <button className="pearl-button pearl-button--compact" type="button" onClick={() => api('/store/equip', { body: { itemId: item.id } })}>Equipar</button>
                : <button className="pearl-button pearl-button--compact" type="button" disabled title="El checkout redirige al proveedor; la acreditación llega por webhook firmado">{me ? 'Comprar' : 'Entrá para comprar'}</button>}
            </div>
          </article>;
        })}</div> : <PearlEmpty icon="pack">{store.data ? 'No hay productos disponibles.' : store.err ? 'No se pudo cargar la tienda.' : 'Cargando productos…'}</PearlEmpty>}
      </section>
    </div>
  );
}
