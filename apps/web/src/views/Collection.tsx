import { useDeferredValue, useEffect, useMemo, useRef, useState, type DragEvent, type DragEventHandler } from 'react';
import type { Rarity, TazoView } from '@aguro/shared';
import { RARITIES } from '@aguro/shared';
import { api } from '../lib/api';
import { useMe } from '../lib/session';
import { useFetch } from '../lib/useFetch';
import { TazoCard } from '../components/TazoCard';
import { TazoDetail } from '../components/TazoDetail';
import { PearlIcon } from '../components/PearlIcon';
import { PearlEmpty, PearlPageTitle } from '../components/PearlUI';
import { setTazoDragImage } from './tazoDragImage';

const RLABEL: Record<Rarity, string> = { common: 'Común', uncommon: 'Poco común', rare: 'Raro', epic: 'Épico', legendary: 'Legendario', mythic: 'Mítico' };
const TOWER_SIZE = 5;
type Owned = TazoView & { isMain: boolean; locked: boolean; towerSlot: number | null };
type DragSource = 'collection' | 'main' | 'tower';
type DragItem = { id: string; source: DragSource };
type DropFeedback = { zone: DragSource; id: string };
const searchKey = (text: string) => text.toLocaleLowerCase('es-AR').normalize('NFD').replace(/\p{M}/gu, '').trim();

/** Un tazo redondo chico (con su aro de rareza) para los casilleros de principal y torre. */
function Slot({ t, onClick, label, draggable = false, onDragStart, onDragEnd, onDragOver, onDragLeave, onDrop, highlighted = false, landed = false }: {
  t?: Owned | null; onClick?: () => void; label: string; draggable?: boolean;
  onDragStart?: DragEventHandler<HTMLButtonElement>; onDragEnd?: DragEventHandler<HTMLButtonElement>;
  onDragOver?: DragEventHandler<HTMLButtonElement>; onDragLeave?: DragEventHandler<HTMLButtonElement>; onDrop?: DragEventHandler<HTMLButtonElement>; highlighted?: boolean; landed?: boolean;
}) {
  return (
    <button type="button" className={`slot pearl-slot ${t ? `r-${t.rarity}` : 'empty'}${highlighted ? ' drop-target' : ''}${landed ? ' is-landed' : ''}`} onClick={onClick} draggable={draggable && !t?.locked} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop} aria-label={t ? `${label} · ${t.name}` : label} title={t ? `${t.name}${t.series ? ' · ' + t.series : ''}` : label}>
      {t ? <span className="ring" key={t.id}><img src={t.imageUrl} alt="" draggable={false} /></span> : <PearlIcon name="plus" />}
    </button>
  );
}

export default function Collection() {
  const { me, loading, refresh } = useMe();
  const { data, reload, err: loadError } = useFetch<{ tazos: Owned[] }>(me ? '/collection' : null);
  const [f, setF] = useState<Rarity | 'all'>('all'), [sel, setSel] = useState<Owned | null>(null), [err, setErr] = useState('');
  const [query, setQuery] = useState('');
  const search = useDeferredValue(searchKey(query));
  const [dragging, setDragging] = useState<DragItem | null>(null), [dropTarget, setDropTarget] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<DropFeedback | null>(null);
  const lifted = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!feedback) return;
    const timeout = window.setTimeout(() => setFeedback(null), 900);
    return () => window.clearTimeout(timeout);
  }, [feedback]);

  // Los repetidos (mismo personaje) se muestran una sola vez con la cantidad. El representante es el principal si lo hay, si no uno libre.
  const { all, groups, main, tower } = useMemo(() => {
    const all = data?.tazos ?? [];
    const groups = new Map<string, { rep: Owned; all: Owned[]; search: string }>();
    for (const t of all) {
      const g = groups.get(t.defId);
      if (g) g.all.push(t);
      else groups.set(t.defId, { rep: t, all: [t], search: searchKey(`${t.name} ${t.series ?? ''}`) });
    }
    for (const g of groups.values()) g.rep = g.all.find(x => x.isMain) ?? g.all.find(x => !x.locked) ?? g.rep;
    return { all, groups, main: all.find(t => t.isMain) ?? null,
      tower: all.filter(t => t.towerSlot != null).sort((a, b) => a.towerSlot! - b.towerSlot!) };
  }, [data]);
  const list = useMemo(() => [...groups.values()].filter(g => (f === 'all' || g.rep.rarity === f) && g.search.includes(search)), [groups, f, search]);
  const selGroup = sel ? groups.get(sel.defId) : undefined;
  if (loading) return null;
  if (!me) return <div className="pearl-section-page"><PearlPageTitle title="Colección" /><section className="pearl-panel pearl-glass pearl-guest">
    <PearlEmpty icon="collection">Iniciá sesión para ver tu colección.</PearlEmpty>
    <a className="pearl-button pearl-button--solid" href="/api/auth/discord"><PearlIcon name="discord" /> Entrar con Discord</a>
  </section></div>;

  const run = async (fn: () => Promise<unknown>, landed?: DropFeedback) => {
    setErr('');
    try { await fn(); setSel(null); if (landed) setFeedback(landed); reload(); void refresh(); }
    catch (e) { setErr((e as Error).message); }
  };
  const saveTower = (ids: string[], landed?: DropFeedback) => run(() => api('/tower', { method: 'PUT', body: { tazoIds: ids } }), landed);
  const startDrag = (e: DragEvent<HTMLButtonElement>, id: string, source: DragSource) => {
    const item = { id, source };
    e.dataTransfer.setData('text/plain', JSON.stringify(item));
    e.dataTransfer.effectAllowed = 'move';
    const face = e.currentTarget.querySelector<HTMLElement>('.ring');
    if (face) setTazoDragImage(e.dataTransfer, face);
    lifted.current = face;
    lifted.current?.classList.add('is-lifted');
    setFeedback(null);
    setDragging(item);
  };
  const finishDrag = () => {
    lifted.current?.classList.remove('is-lifted');
    lifted.current = null;
    setDragging(null);
    setDropTarget(null);
  };
  const dragOver = (e: DragEvent, target: string) => {
    if (!dragging || (target === 'collection' && dragging.source === 'collection')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDropTarget(target);
  };
  const dragLeave = (e: DragEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTarget(null);
  };
  const readDrag = (e: DragEvent): DragItem | null => {
    try { const item = JSON.parse(e.dataTransfer.getData('text/plain')) as DragItem; return item?.id && item?.source ? item : null; } catch { return null; }
  };
  const dropMain = (e: DragEvent) => {
    e.preventDefault(); const item = readDrag(e); finishDrag(); if (!item) return;
    const t = all.find((x) => x.id === item.id); if (!t || t.locked) return;
    void run(() => api('/packs/main', { body: { tazoId: item.id } }), { zone: 'main', id: item.id });
  };
  const dropTower = (e: DragEvent, index: number) => {
    e.preventDefault(); const item = readDrag(e); finishDrag(); if (!item) return;
    const t = all.find((x) => x.id === item.id); if (!t || t.locked) return;
    if (t.isMain) { setErr('Arrastrá el tazo principal a la colección antes de agregarlo a la torre.'); return; }
    const ids = tower.map((x) => x.id), old = ids.indexOf(item.id);
    if (old >= 0) { ids.splice(old, 1); ids.splice(Math.min(index, ids.length), 0, item.id); }
    else if (ids.length < TOWER_SIZE) ids.splice(Math.min(index, ids.length), 0, item.id);
    else ids[index] = item.id;
    void saveTower(ids, { zone: 'tower', id: item.id });
  };
  const dropCollection = (e: DragEvent) => {
    e.preventDefault(); const item = readDrag(e); finishDrag(); if (!item) return;
    if (item.source === 'main' && main?.id === item.id) void run(() => api('/packs/main', { method: 'DELETE' }), { zone: 'collection', id: main.defId });
    else if (item.source === 'tower') {
      const removed = tower.find(x => x.id === item.id);
      if (removed) void saveTower(tower.filter(x => x.id !== item.id).map(x => x.id), { zone: 'collection', id: removed.defId });
    }
  };

  const actionsFor = (g: { all: Owned[] }) => {
    const isMain = g.all.some((x) => x.isMain), inTower = g.all.filter((x) => x.towerSlot != null);
    const free = g.all.find((x) => !x.locked && !x.isMain && x.towerSlot == null);
    const out: { label: string; onClick: () => void; disabled?: boolean; alt?: boolean }[] = [];
    out.push(isMain ? { label: 'Quitar principal', onClick: () => void run(() => api('/packs/main', { method: 'DELETE' })) }
      : g.all.some((x) => !x.locked) ? { label: 'Usar como principal', onClick: () => void run(() => api('/packs/main', { body: { tazoId: (free ?? g.all.find((x) => !x.locked && !x.isMain))!.id } })) }
      : { label: 'En apuesta', onClick: () => {}, disabled: true });
    if (inTower.length) out.push({ label: 'Quitar de la torre', alt: true, onClick: () => void saveTower(tower.filter((x) => x.id !== inTower[inTower.length - 1]!.id).map((x) => x.id)) });
    if (free) out.push({ label: tower.length >= TOWER_SIZE ? 'Torre completa (5/5)' : 'Agregar a la torre', alt: true, disabled: tower.length >= TOWER_SIZE, onClick: () => void saveTower([...tower.map((x) => x.id), free.id]) });
    return out;
  };

  return (
    <div className="pearl-section-page pearl-collection">
      <PearlPageTitle title="Colección">
        <span className="pearl-section-stat"><b className="pearl-value" key={groups.size}>{groups.size}</b> distintos <span aria-hidden="true">·</span> <b>{all.length}</b> en total</span>
      </PearlPageTitle>

      <div className={`pearl-formation${dragging ? ' is-dragging' : ''}`}>
        <section className="pearl-formation-main pearl-panel pearl-glass" aria-labelledby="pearl-main-title">
          <div className="pearl-formation-stage">
            <Slot t={main} label="Tazo principal · soltá un tazo aquí" draggable={!!main && !main.locked}
              onClick={main ? () => setSel(main) : undefined} onDragStart={main ? (e) => startDrag(e, main.id, 'main') : undefined}
              onDragEnd={finishDrag}
              onDragOver={e => dragOver(e, 'main')} onDragLeave={dragLeave} onDrop={dropMain} highlighted={dropTarget === 'main'} landed={feedback?.zone === 'main' && feedback.id === main?.id} />
          </div>
          <div><h2 id="pearl-main-title">Tazo principal</h2>
            {main && <p className="pearl-formation-name">{main.name}</p>}
            <p className="pearl-section-note">Es el que usás para golpear la torre rival.</p>
          </div>
        </section>
        <section className="pearl-formation-tower pearl-panel pearl-glass" aria-labelledby="pearl-tower-title">
            <div className="pearl-section-between"><h2 id="pearl-tower-title"><PearlIcon name="collection" /> Tu torre</h2><span className="pearl-section-stat"><b className="pearl-value" key={tower.length}>{tower.length}</b>/{TOWER_SIZE}</span></div>
            <ol className="pearl-tower-slots">
            {Array.from({ length: TOWER_SIZE }, (_, i) => <li key={i}><Slot t={tower[i]} label={`Torre ${i + 1} · soltá un tazo aquí`}
              draggable={!!tower[i] && !tower[i]!.locked} onClick={tower[i] ? () => setSel(tower[i]!) : undefined}
              onDragStart={tower[i] ? (e) => startDrag(e, tower[i]!.id, 'tower') : undefined} onDragEnd={finishDrag}
              onDragOver={e => dragOver(e, `tower-${i}`)} onDragLeave={dragLeave} onDrop={e => dropTower(e, i)} highlighted={dropTarget === `tower-${i}`} landed={feedback?.zone === 'tower' && feedback.id === tower[i]?.id} /><span>{String(i + 1).padStart(2, '0')}</span></li>)}
            </ol>
            <p className="pearl-section-note">El rival golpea estas cinco fichas. Los espacios vacíos se completan con tus mejores tazos.</p>
        </section>
        {dragging && <p className="pearl-drag-note">Soltá en un círculo para colocar o en la galería para quitar.</p>}
      </div>
      {err && <p className="pearl-message" role="alert">{err}</p>}

      <section className={`pearl-gallery ${dropTarget === 'collection' ? 'is-drop-target' : ''}`} aria-labelledby="pearl-gallery-title" onDragOver={e => dragOver(e, 'collection')} onDragLeave={dragLeave} onDrop={dropCollection}>
        <div className="pearl-gallery-bar">
          <div className="pearl-section-between"><h2 id="pearl-gallery-title"><PearlIcon name="collection" /> Galería</h2><span className="pearl-section-stat" aria-live="polite"><b>{list.length}</b> de {groups.size}</span></div>
          <label className="pearl-search"><PearlIcon name="search" /><input type="search" aria-label="Buscar por personaje o serie" placeholder="Buscar personaje o serie" value={query} onChange={e => setQuery(e.target.value)} /></label>
        </div>
        <div className="pearl-filters" role="group" aria-label="Filtrar por rareza">{(['all', ...RARITIES] as const).map(r => (
          <button key={r} type="button" className={r === 'all' ? undefined : `r-${r}`} aria-pressed={f === r} onClick={() => setF(r)}>{r !== 'all' && <PearlIcon name="spark" />}{r === 'all' ? 'Todos' : RLABEL[r]}</button>
        ))}</div>
        {list.length ? <div className="pearl-gallery-grid">
          {list.map(({ rep: t, all: grp }) => {
            const dragTazo = grp.find((x) => !x.locked && !x.isMain && x.towerSlot == null) ?? grp.find((x) => !x.locked && !x.isMain) ?? grp.find((x) => !x.locked);
            const source: DragSource = dragTazo?.isMain ? 'main' : dragTazo?.towerSlot != null ? 'tower' : 'collection';
            return <TazoCard key={t.defId} t={t} count={grp.length} selected={sel?.defId === t.defId} draggable={!!dragTazo} pearl dragFaceOnly
              className={feedback?.zone === 'collection' && feedback.id === t.defId ? 'is-landed' : undefined}
              onDragStart={dragTazo ? (e) => startDrag(e, dragTazo.id, source) : undefined} onDragEnd={finishDrag}
              badge={t.isMain ? <><PearlIcon name="spark" /> Principal</> : grp.some(x => x.towerSlot != null) ? <><PearlIcon name="collection" /> En torre</> : grp.every(x => x.locked) ? <><PearlIcon name="lock" /> En apuesta</> : undefined} onClick={() => setSel(t)} />;
          })}
        </div> : <PearlEmpty icon={data && all.length ? 'search' : 'collection'}>{data ? all.length ? 'No hay tazos que coincidan con tu búsqueda.' : 'Todavía no tenés tazos en tu colección.' : loadError ? 'No se pudo cargar tu colección.' : 'Cargando colección…'}</PearlEmpty>}
        <p className="pearl-section-note pearl-gallery-help">Tocá un tazo para ver su ficha. También podés arrastrarlo a la formación para colocarlo o devolverlo a la galería para quitarlo.</p>
      </section>
      {sel && selGroup && <TazoDetail t={sel.towerSlot != null ? sel : selGroup.rep} count={selGroup.all.length} onClose={() => setSel(null)} actions={actionsFor(selGroup)} pearl />}
    </div>
  );
}
