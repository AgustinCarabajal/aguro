import { useState } from 'react';
import type { Rarity, TazoView } from '@aguro/shared';
import { RARITIES } from '@aguro/shared';
import { api } from '../lib/api';
import { useMe } from '../lib/session';
import { useFetch } from '../lib/useFetch';
import { TazoCard } from '../components/TazoCard';
import { TazoDetail } from '../components/TazoDetail';

const RLABEL: Record<Rarity, string> = { common: 'Común', uncommon: 'Poco común', rare: 'Raro', epic: 'Épico', legendary: 'Legendario', mythic: 'Mítico' };
const TOWER_SIZE = 5;
type Owned = TazoView & { isMain: boolean; locked: boolean; towerSlot: number | null };

/** Un tazo redondo chico (con su aro de rareza) para los casilleros de principal y torre. */
function Slot({ t, onClick, label }: { t?: Owned | null; onClick?: () => void; label: string }) {
  return (
    <button type="button" className={`slot ${t ? `r-${t.rarity}` : 'empty'}`} onClick={onClick} disabled={!onClick} title={t ? `${t.name}${t.series ? ' · ' + t.series : ''}` : label}>
      {t ? <span className="ring"><img src={t.imageUrl} alt={t.name} draggable={false} /></span> : <span className="slot-plus">+</span>}
    </button>
  );
}

export default function Collection() {
  const { me, loading, refresh } = useMe();
  const { data, reload } = useFetch<{ tazos: Owned[] }>(me ? '/collection' : null);
  const [f, setF] = useState<Rarity | 'all'>('all'), [sel, setSel] = useState<Owned | null>(null), [err, setErr] = useState('');
  if (loading) return null;
  if (!me) return <div className="card"><p>Iniciá sesión para ver tu colección.</p><a className="btn" href="/api/auth/discord">Entrar con Discord</a></div>;

  // Los repetidos (mismo personaje) se muestran una sola vez con la cantidad. El representante es el principal si lo hay, si no uno libre.
  const all = data?.tazos ?? [];
  const groups = new Map<string, { rep: Owned; all: Owned[] }>();
  for (const t of all) { const g = groups.get(t.defId); if (g) g.all.push(t); else groups.set(t.defId, { rep: t, all: [t] }); }
  for (const g of groups.values()) g.rep = g.all.find((x) => x.isMain) ?? g.all.find((x) => !x.locked) ?? g.all[0]!;
  const list = [...groups.values()].filter((g) => f === 'all' || g.rep.rarity === f);
  const selGroup = sel ? groups.get(sel.defId) : undefined;
  const main = all.find((t) => t.isMain) ?? null;
  const tower = all.filter((t) => t.towerSlot != null).sort((a, b) => a.towerSlot! - b.towerSlot!);

  const run = async (fn: () => Promise<unknown>) => { setErr(''); try { await fn(); setSel(null); reload(); void refresh(); } catch (e) { setErr((e as Error).message); } };
  const saveTower = (ids: string[]) => run(() => api('/tower', { method: 'PUT', body: { tazoIds: ids } }));

  const actionsFor = (g: { all: Owned[] }) => {
    const isMain = g.all.some((x) => x.isMain), inTower = g.all.filter((x) => x.towerSlot != null);
    const free = g.all.find((x) => !x.locked && !x.isMain && x.towerSlot == null);
    const out: { label: string; onClick: () => void; disabled?: boolean; alt?: boolean }[] = [];
    out.push(isMain ? { label: '★ Es tu principal', onClick: () => {}, disabled: true }
      : g.all.some((x) => !x.locked) ? { label: 'Usar como principal', onClick: () => void run(() => api('/packs/main', { body: { tazoId: (free ?? g.all.find((x) => !x.locked && !x.isMain))!.id } })) }
      : { label: '🔒 En apuesta', onClick: () => {}, disabled: true });
    if (inTower.length) out.push({ label: '− Quitar de la torre', alt: true, onClick: () => void saveTower(tower.filter((x) => x.id !== inTower[inTower.length - 1]!.id).map((x) => x.id)) });
    if (free) out.push({ label: tower.length >= TOWER_SIZE ? 'Torre completa (5/5)' : '+ Agregar a la torre', alt: true, disabled: tower.length >= TOWER_SIZE, onClick: () => void saveTower([...tower.map((x) => x.id), free.id]) });
    return out;
  };

  return (
    <div>
      <h2>Colección <small className="muted">({groups.size} distintos · {all.length} en total)</small></h2>

      <section className="card loadout">
        <div className="loadout-col">
          <h4>Tazo principal</h4>
          <Slot t={main} label="Elegí tu principal" onClick={main ? () => setSel(main) : undefined} />
          <small className="muted">Con este golpeás la torre del rival. Tu rival lo ve cuando te toca tirar.</small>
        </div>
        <div className="loadout-col grow">
          <h4>Tu torre <span className="muted">({tower.length}/{TOWER_SIZE})</span></h4>
          <div className="row">{Array.from({ length: TOWER_SIZE }, (_, i) => <Slot key={i} t={tower[i]} label="Vacío: se completa solo con tus mejores tazos" onClick={tower[i] ? () => setSel(tower[i]!) : undefined} />)}</div>
          <small className="muted">Son los 5 tazos que golpea tu rival, y ve cuando tira. Lo que falte se completa solo con tus mejores. Abrí un tazo de abajo para agregarlo.</small>
        </div>
      </section>
      {err && <p className="err">{err}</p>}

      <div className="tabs">{(['all', ...RARITIES] as const).map((r) => <button key={r} className={f === r ? 'on' : ''} onClick={() => setF(r)}>{r === 'all' ? 'Todos' : RLABEL[r]}</button>)}</div>
      <div className="row wrap">
        {list.map(({ rep: t, all: grp }) => (
          <TazoCard key={t.defId} t={t} count={grp.length}
            badge={t.isMain ? '★ Principal' : grp.some((x) => x.towerSlot != null) ? '🗼 En torre' : grp.every((x) => x.locked) ? '🔒 En apuesta' : undefined} onClick={() => setSel(t)} />
        ))}
      </div>
      <p className="muted">Tocá un tazo para ver su ficha, elegirlo como principal o ponerlo en tu torre. Los tazos en apuesta no se pueden cambiar.</p>
      {sel && selGroup && <TazoDetail t={selGroup.rep.defId === sel.defId && sel.towerSlot != null ? sel : selGroup.rep} count={selGroup.all.length} onClose={() => setSel(null)} actions={actionsFor(selGroup)} />}
    </div>
  );
}
