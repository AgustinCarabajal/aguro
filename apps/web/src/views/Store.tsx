import { api, ApiError } from '../lib/api';
import { useMe } from '../lib/session';
import { useFetch } from '../lib/useFetch';
import { useState } from 'react';

type Item = { id: string; kind: string; name: string; price_cents: number };
type Tier = { tier_no: number; track: 'free' | 'premium'; wins_needed: number; reward_type: string; reward_ref: string };
type Pass = { season: { name: string; endsAt: string }; wins: number; premium: boolean; claimed: string[]; tiers: Tier[] };

export default function Store() {
  const { me, refresh } = useMe();
  const store = useFetch<{ items: Item[]; owned: string[] }>('/store');
  const pass = useFetch<{ pass: Pass | null }>('/pass');
  const [msg, setMsg] = useState('');
  const p = pass.data?.pass;
  const claim = async (t: Tier) => { try { await api('/pass/claim', { body: { tier: t.tier_no, track: t.track } }); pass.reload(); void refresh(); } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Error'); } };
  const rows = p ? [...new Set(p.tiers.map((t) => t.tier_no))] : [];
  return (
    <div className="grid">
      <section className="card"><h2>Pase de Batalla {p && `· ${p.season.name}`}</h2>
        {msg && <p className="err">{msg}</p>}
        {p ? <table className="pass"><thead><tr><th>Hito</th><th>Free</th><th>Premium {p.premium ? '⭐' : '🔒'}</th></tr></thead><tbody>
          {rows.map((n) => <tr key={n}><td>{p.tiers.find((t) => t.tier_no === n)!.wins_needed} wins</td>
            {(['free', 'premium'] as const).map((tr) => { const t = p.tiers.find((x) => x.tier_no === n && x.track === tr); if (!t) return <td key={tr}>—</td>;
              const done = p.claimed.includes(`${n}:${tr}`), can = p.wins >= t.wins_needed && (tr === 'free' || p.premium);
              return <td key={tr}>{t.reward_type} {t.reward_ref} <button className="btn sm" disabled={done || !can} onClick={() => claim(t)}>{done ? '✓' : 'Reclamar'}</button></td>; })}</tr>)}
        </tbody></table> : <p className="muted">Sin temporada activa.</p>}
        {p && !p.premium && <p className="muted">Activá Aguro Pass para reclamar el track premium, incluidos los hitos que ya alcanzaste.</p>}
      </section>
      <section className="card"><h2>Tienda</h2>
        <p className="muted">Los cosméticos no cambian ni ocultan la rareza del tazo.</p>
        <div className="row wrap">{store.data?.items.map((i) => (
          <div key={i.id} className="item"><b>{i.name}</b><small>{i.kind}</small><span>${(i.price_cents / 100).toFixed(2)}</span>
            {store.data!.owned.includes(i.id) ? <button className="btn sm" onClick={() => api('/store/equip', { body: { itemId: i.id } })}>Equipar</button>
              : <button className="btn sm" disabled title="El checkout redirige al proveedor; la acreditación llega por webhook firmado">{me ? 'Comprar' : 'Entrá para comprar'}</button>}</div>))}
        </div>
      </section>
    </div>
  );
}
