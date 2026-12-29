import { useState, type DragEvent, type DragEventHandler } from 'react';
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
type DragSource = 'collection' | 'main' | 'tower';
type DragItem = { id: string; source: DragSource };

/** Un tazo redondo chico (con su aro de rareza) para los casilleros de principal y torre. */
function Slot({ t, onClick, label, draggable = false, onDragStart, onDragEnd, onDragOver, onDragLeave, onDrop, highlighted = false }: {
  t?: Owned | null; onClick?: () => void; label: string; draggable?: boolean;
  onDragStart?: DragEventHandler<HTMLButtonElement>; onDragEnd?: DragEventHandler<HTMLButtonElement>;
  onDragOver?: DragEventHandler<HTMLButtonElement>; onDragLeave?: DragEventHandler<HTMLButtonElement>; onDrop?: DragEventHandler<HTMLButtonElement>; highlighted?: boolean;
}) {
  return (
    <button type="button" className={`slot ${t ? `r-${t.rarity}` : 'empty'} ${highlighted ? 'drop-target' : ''}`} onClick={onClick} draggable={draggable && !t?.locked} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop} aria-label={label} title={t ? `${t.name}${t.series ? ' · ' + t.series : ''}` : label}>
      {t ? <span className="ring"><img src={t.imageUrl} alt={t.name} draggable={false} /></span> : <span className="slot-plus">+</span>}
    </button>
  );
}

export default function Collection() {
  const { me, loading, refresh } = useMe();
  const { data, reload } = useFetch<{ tazos: Owned[] }>(me ? '/collection' : null);
  const [f, setF] = useState<Rarity | 'all'>('all'), [sel, setSel] = useState<Owned | null>(null), [err, setErr] = useState('');
  const [dragging, setDragging] = useState<DragItem | null>(null), [dropTarget, setDropTarget] = useState<string | null>(null);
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
  const startDrag = (e: DragEvent, id: string, source: DragSource) => {
    const item = { id, source }; e.dataTransfer.setData('text/plain', JSON.stringify(item)); e.dataTransfer.effectAllowed = 'move'; setDragging(item);
  };
  const readDrag = (e: DragEvent): DragItem | null => {
    try { const item = JSON.parse(e.dataTransfer.getData('text/plain')) as DragItem; return item?.id && item?.source ? item : null; } catch { return null; }
  };
  const dropMain = (e: DragEvent) => {
    e.preventDefault(); setDropTarget(null); const item = readDrag(e); if (!item) return;
    const t = all.find((x) => x.id === item.id); if (!t || t.locked) return;
    void run(() => api('/packs/main', { body: { tazoId: item.id } }));
  };
  const dropTower = (e: DragEvent, index: number) => {
    e.preventDefault(); setDropTarget(null); const item = readDrag(e); if (!item) return;
    const t = all.find((x) => x.id === item.id); if (!t || t.locked) return;
    if (t.isMain) { setErr('Arrastrá el tazo principal a la colección antes de agregarlo a la torre.'); return; }
    const ids = tower.map((x) => x.id), old = ids.indexOf(item.id);
    if (old >= 0) { ids.splice(old, 1); ids.splice(Math.min(index, ids.length), 0, item.id); }
    else if (ids.length < TOWER_SIZE) ids.splice(Math.min(index, ids.length), 0, item.id);
    else ids[index] = item.id;
    void saveTower(ids);
  };
  const dropCollection = (e: DragEvent) => {
    e.preventDefault(); setDropTarget(null); const item = readDrag(e); if (!item) return;
    if (item.source === 'main' && main?.id === item.id) void run(() => api('/packs/main', { method: 'DELETE' }));
    else if (item.source === 'tower' && tower.some((x) => x.id === item.id)) void saveTower(tower.filter((x) => x.id !== item.id).map((x) => x.id));
  };

  const actionsFor = (g: { all: Owned[] }) => {
    const isMain = g.all.some((x) => x.isMain), inTower = g.all.filter((x) => x.towerSlot != null);
    const free = g.all.find((x) => !x.locked && !x.isMain && x.towerSlot == null);
    const out: { label: string; onClick: () => void; disabled?: boolean; alt?: boolean }[] = [];
    out.push(isMain ? { label: '− Quitar principal', onClick: () => void run(() => api('/packs/main', { method: 'DELETE' })) }
      : g.all.some((x) => !x.locked) ? { label: 'Usar como principal', onClick: () => void run(() => api('/packs/main', { body: { tazoId: (free ?? g.all.find((x) => !x.locked && !x.isMain))!.id } })) }
      : { label: '🔒 En apuesta', onClick: () => {}, disabled: true });
    if (inTower.length) out.push({ label: '− Quitar de la torre', alt: true, onClick: () => void saveTower(tower.filter((x) => x.id !== inTower[inTower.length - 1]!.id).map((x) => x.id)) });
    if (free) out.push({ label: tower.length >= TOWER_SIZE ? 'Torre completa (5/5)' : '+ Agregar a la torre', alt: true, disabled: tower.length >= TOWER_SIZE, onClick: () => void saveTower([...tower.map((x) => x.id), free.id]) });
    return out;
  };

  return (
    <div>
      <h2>Colección <small className="muted">({groups.size} distintos · {all.length} en total)</small></h2>

      <div className="loadout-sticky">
        <section className="card loadout">
          <div className={`loadout-col main-drop ${dropTarget === 'main' ? 'drop-active' : ''}`}>
            <h4>Tazo principal</h4>
            <Slot t={main} label="Tazo principal · soltá un tazo aquí" draggable={!!main && !main.locked}
              onClick={main ? () => setSel(main) : undefined} onDragStart={main ? (e) => startDrag(e, main.id, 'main') : undefined}
              onDragEnd={() => { setDragging(null); setDropTarget(null); }}
              onDragOver={(e) => { e.preventDefault(); setDropTarget('main'); }} onDragLeave={() => setDropTarget(null)} onDrop={dropMain} highlighted={dropTarget === 'main'} />
            <small className="muted">Con este golpeás la torre del rival. Tu rival lo ve cuando te toca tirar.</small>
          </div>
          <div className="loadout-col grow">
            <h4>Tu torre <span className="muted">({tower.length}/{TOWER_SIZE})</span></h4>
            <div className="row tower-slots">{Array.from({ length: TOWER_SIZE }, (_, i) => <Slot key={i} t={tower[i]} label={`Torre ${i + 1} · soltá un tazo aquí`}
              draggable={!!tower[i] && !tower[i]!.locked} onClick={tower[i] ? () => setSel(tower[i]!) : undefined}
              onDragStart={tower[i] ? (e) => startDrag(e, tower[i]!.id, 'tower') : undefined} onDragEnd={() => { setDragging(null); setDropTarget(null); }}
              onDragOver={(e) => { e.preventDefault(); setDropTarget(`tower-${i}`); }} onDragLeave={() => setDropTarget(null)} onDrop={(e) => dropTower(e, i)} highlighted={dropTarget === `tower-${i}`} />)}</div>
            <small className="muted">Son los 5 tazos que golpea tu rival, y ve cuando tira. Lo que falte se completa solo con tus mejores.</small>
          </div>
          {dragging && <div className="loadout-drag-note">Soltá en un círculo para colocar o en la colección para quitar.</div>}
        </section>
      </div>
      {err && <p className="err">{err}</p>}

      <div className={`collection-items ${dropTarget === 'collection' ? 'drop-active' : ''}`} onDragOver={(e) => { e.preventDefault(); setDropTarget('collection'); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTarget(null); }} onDrop={dropCollection}>
        <div className="tabs">{(['all', ...RARITIES] as const).map((r) => <button key={r} className={f === r ? 'on' : ''} onClick={() => setF(r)}>{r === 'all' ? 'Todos' : RLABEL[r]}</button>)}</div>
        <div className="row wrap collection-cards">
          {list.map(({ rep: t, all: grp }) => {
            const dragTazo = grp.find((x) => !x.locked && !x.isMain && x.towerSlot == null) ?? grp.find((x) => !x.locked && !x.isMain) ?? grp.find((x) => !x.locked);
            const source: DragSource = dragTazo?.isMain ? 'main' : dragTazo?.towerSlot != null ? 'tower' : 'collection';
            return <TazoCard key={t.defId} t={t} count={grp.length} draggable={!!dragTazo}
              onDragStart={dragTazo ? (e) => startDrag(e, dragTazo.id, source) : undefined} onDragEnd={() => { setDragging(null); setDropTarget(null); }}
              badge={t.isMain ? '★ Principal' : grp.some((x) => x.towerSlot != null) ? '🗼 En torre' : grp.every((x) => x.locked) ? '🔒 En apuesta' : undefined} onClick={() => setSel(t)} />;
          })}
        </div>
        <p className="muted collection-help">Arrastrá un tazo a Principal o a un espacio de la torre. Arrastrá uno del panel superior hasta acá para quitarlo. También podés tocarlo para abrir su ficha.</p>
      </div>
      {sel && selGroup && <TazoDetail t={selGroup.rep.defId === sel.defId && sel.towerSlot != null ? sel : selGroup.rep} count={selGroup.all.length} onClose={() => setSel(null)} actions={actionsFor(selGroup)} />}
    </div>
  );
}
