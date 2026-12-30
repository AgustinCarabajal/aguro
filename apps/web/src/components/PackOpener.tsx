import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { TazoView } from '@aguro/shared';
import { api, ApiError } from '../lib/api';
import { useMe } from '../lib/session';
import { TazoDetail } from './TazoDetail';
import { TazoCard } from './TazoCard';
import { PearlIcon } from './PearlIcon';

const ORDER = ['mythic', 'legendary', 'epic', 'rare', 'uncommon', 'common'];
const rank = (r: string) => ORDER.indexOf(r);
const SHOWN = 5; // los pulls más importantes que salen del sobre

const LABEL: Record<string, string> = { common: 'Común', uncommon: 'Poco común', rare: 'Raro', epic: 'Épico', legendary: 'Legendario', mythic: 'Mítico' };
/** Destellos por rareza: épico = uno chico; legendario/mítico = varios. */
const SPARKS: Record<string, number> = { epic: 1, legendary: 4, mythic: 5 };
/** Fases del sobre en el modal: cerrado (esperando click) -> cutting (corte horizontal) -> open (tazos saliendo por detrás). */
type Phase = 'closed' | 'cutting' | 'open';

/**
 * Abre un sobre (demo para invitados). El botón solo muestra el sobre en un modal; el sobre se gasta al hacer click en él.
 * Idempotency-Key por intento => un doble click nunca gasta dos sobres.
 */
type Kind = 'normal' | 'legendary';
const KINDS: Record<Kind, { art: string; name: string; hint: string }> = {
  normal: { art: 'booster', name: 'Sobre normal', hint: 'Tocá el sobre para abrirlo' },
  legendary: { art: 'legendary', name: 'Sobre premium', hint: 'Garantiza un legendario o mítico' },
};

export function PackOpener({ label = 'Abrir sobre', presentation = 'default' }: { label?: string; presentation?: 'default' | 'pearl' }) {
  const { me, refresh } = useMe();
  // Tipos de sobre que el usuario puede abrir ahora (invitado: solo el de prueba). Con 2 o más aparece la rueda para elegir.
  const kinds: Kind[] = !me ? ['normal'] : [...(me.packs > 0 ? ['normal' as const] : []), ...(me.legendaryPacks > 0 ? ['legendary' as const] : [])];
  const [kind, setKind] = useState<Kind>('normal');
  const art = KINDS[kind].art; // imágenes del sobre elegido
  const [modal, setModal] = useState(false), [phase, setPhase] = useState<Phase>('closed');
  const [drops, setDrops] = useState<TazoView[] | null>(null), [err, setErr] = useState(''), [demo, setDemo] = useState(false), [pickMain, setPickMain] = useState(false), [zoom, setZoom] = useState<TazoView | null>(null), [count, setCount] = useState(1), [all, setAll] = useState(false), [opened, setOpened] = useState(1);
  const busy = useRef(false);
  const [sp, setSp] = useSearchParams();

  const show = () => { if (kinds.length && !kinds.includes(kind)) setKind(kinds[0]!); setErr(''); setDrops(null); setPhase('closed'); setPickMain(false); setAll(false); setCount(1); setModal(true); };
  const close = () => { if (zoom) return setZoom(null); if (all) return setAll(false); if (!pickMain && phase !== 'cutting') setModal(false); };
  // Con más sobres disponibles: vuelve al sobre cerrado sin salir del modal.
  const another = () => { if (kinds.length && !kinds.includes(kind)) setKind(kinds[0]!); setDrops(null); setErr(''); setZoom(null); setDemo(false); setPickMain(false); setAll(false); setCount(1); setPhase('closed'); };
  const avail = !me ? 1 : kind === 'legendary' ? me.legendaryPacks : me.packs; // sobres del tipo elegido
  const counts = [...new Set([1, 5, 10, avail].filter((c) => c >= 1 && c <= avail && c <= 50))].sort((a, b) => a - b);
  const eff = Math.min(count, Math.max(1, avail));
  const left = (me?.packs ?? 0) + (me?.legendaryPacks ?? 0); // todos los sobres que te quedan, de cualquier tipo
  // `?open=1` (desde el contador de sobres del header): abre directo el modal de apertura.
  useEffect(() => { if (!sp.get('open')) return; const q = new URLSearchParams(sp); q.delete('open'); setSp(q, { replace: true }); if (!modal && (!me || left > 0)) show(); }, [sp]); // eslint-disable-line
  // Los pulls más importantes (por rareza); si hay más de los que entran, el resto va en "Ver todos".
  const shown = drops && drops.length > SHOWN ? drops.map((t, i) => [t, i] as const).sort((a, b) => rank(a[0].rarity) - rank(b[0].rarity) || a[1] - b[1]).slice(0, SHOWN).map(([t]) => t) : drops;
  const grouped = (() => { const m = new Map<string, { t: TazoView; n: number }>(); for (const t of drops ?? []) { const e = m.get(t.defId); if (e) e.n++; else m.set(t.defId, { t, n: 1 }); } return [...m.values()].sort((a, b) => rank(a.t.rarity) - rank(b.t.rarity) || b.n - a.n); })();
  const tally = ORDER.map((r) => [r, (drops ?? []).filter((t) => t.rarity === r).length] as const).filter(([, n]) => n);
  const top = drops?.some((t) => t.rarity === 'mythic') ? 'mythic' : drops?.some((t) => t.rarity === 'legendary') ? 'legendary' : null; // el sunburst de fondo

  // Al hacer click en el sobre: arranca el corte y, en paralelo, se pide el sobre al servidor.
  const tear = async () => {
    if (busy.current || phase !== 'closed') return; busy.current = true; setErr(''); setPhase('cutting');
    try {
      const [r] = await Promise.all([
        api<{ demo: boolean; drops: TazoView[]; needsMain?: boolean; opened?: number }>('/packs/open', { method: 'POST', body: { kind, count: eff }, idem: crypto.randomUUID() }),
        new Promise((res) => setTimeout(res, 950)), // lo que dura el corte
      ]);
      setDemo(r.demo); setOpened(r.opened ?? 1); setPickMain(!!r.needsMain); setDrops(r.drops); setPhase('open');
      await refresh();
    } catch (e) { setErr(e instanceof ApiError ? e.message : 'Error'); setPhase('closed'); } finally { busy.current = false; }
  };
  const chooseMain = async (id: string) => { await api('/packs/main', { body: { tazoId: id } }); setPickMain(false); await refresh(); };
  useEffect(() => { if (!modal) return; const k = (e: KeyboardEvent) => e.key === 'Escape' && close(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); });

  const n = shown?.length ?? 5, wheel = phase === 'closed' && kinds.length > 1;
  const turn = (d: number) => { const i = kinds.indexOf(kind); setKind(kinds[(i + d + kinds.length * 4) % kinds.length]!); };
  useEffect(() => { if (!modal || !wheel) return; const k = (e: KeyboardEvent) => { if (e.key === 'ArrowLeft') turn(-1); if (e.key === 'ArrowRight') turn(1); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); });
  return (
    <div className={presentation === 'pearl' ? 'pearl-pack-launcher' : 'opener'}>
      {presentation === 'default' && <span data-tilt className="tilt-pack"><img className="pack-img" src={`/brand/${me && !me.packs && me.legendaryPacks ? 'legendary-closed' : 'booster'}.webp`} alt="Booster Pack" draggable={false} /></span>}
      {presentation === 'pearl' ? (
        <button type="button" className="pearl-button pearl-button--solid" onClick={show} disabled={!!me && left < 1}>
          <PearlIcon name="spark" />
          <span>{me ? <>{label} (<span key={left} className="pearl-value">{left}</span>)</> : 'Probar sobre demo'}</span>
          <PearlIcon name="arrow" className="pearl-button-tail" />
        </button>
      ) : <button type="button" className="btn big" onClick={show} disabled={!!me && left < 1}>{me ? `${label} (${left})` : 'Probar sobre demo'}</button>}
      {modal && (
        <div className="modal pack-modal" onClick={close}>
          <div className={`pack-stage ${kind}`} onClick={(e) => e.stopPropagation()}>
            {top && phase === 'open' && <div className={`pack-sun sun-${top}`} />}
            <h3 className="pack-title">{phase === 'closed' ? (wheel ? 'Elegí qué sobre abrir' : KINDS[kind].hint) : phase === 'cutting' ? 'Abriendo…' : pickMain ? 'Elegí tu tazo principal' : demo ? 'Sobre de prueba' : opened > 1 ? `¡${opened} sobres abiertos!` : '¡Tu sobre!'}</h3>

            {/* Tazos detrás del sobre: salen por la abertura y se abren en abanico. Sin borde: solo la imagen. */}
            <div className="pack-back" aria-hidden={!drops}>
              {phase === 'open' && <div className="pack-burst" />}
              {shown?.map((t, i) => (
                <button key={t.id} type="button" className={`pk-tazo r-${t.rarity}`} onClick={() => (pickMain ? chooseMain(t.id) : setZoom(t))} title={`${t.name}${t.series ? ' · ' + t.series : ''} · ${LABEL[t.rarity]}`}
                  style={{ ['--i' as string]: i - (n - 1) / 2, ['--d' as string]: `${i * 140}ms`, ['--k' as string]: Math.abs(i - (n - 1) / 2) } as React.CSSProperties}>
                  <span data-tilt className="pk-coin"><img src={t.imageUrl} alt={t.name} draggable={false} /><i className="fx" aria-hidden /></span>
                  {SPARKS[t.rarity] ? Array.from({ length: SPARKS[t.rarity] ?? 0 }, (_, k) => <i key={k} className="spark" style={{ ['--s' as string]: k } as React.CSSProperties} />) : null}
                  <span className="pk-name">{t.name}<em>{LABEL[t.rarity]}</em></span>
                </button>
              ))}
            </div>

            <div className={`pack-front ${phase} ${wheel ? 'has-wheel' : ''}`}>
              {wheel && (
                <div className="pack-wheel" role="listbox" aria-label="Tipo de sobre">
                  {kinds.map((k, i) => {
                    const N = kinds.length, step = Math.min(360 / N, 62), cur = kinds.indexOf(kind);
                    let d = i - cur; if (d > N / 2) d -= N; if (d < -N / 2) d += N; // camino más corto por el círculo
                    const a = (d * step * Math.PI) / 180, R = 0.95; // posición en la órbita: x = seno, profundidad = coseno
                    const depth = (Math.cos(a) + 1) / 2, sel = d === 0;
                    return (
                      <div key={k} className={`wheel-item ${sel ? 'sel' : ''}`} role="option" aria-selected={sel}
                        style={{ transform: `translateX(${(Math.sin(a) * R * 100).toFixed(1)}%) translateY(${((1 - depth) * -9).toFixed(1)}%) scale(${(0.55 + 0.45 * depth).toFixed(3)}) rotateY(${(-d * step * 0.55).toFixed(1)}deg)`, zIndex: Math.round(depth * 10), opacity: 0.45 + 0.55 * depth, filter: sel ? undefined : 'brightness(.6) saturate(.8)' }}>
                        <span data-tilt={sel ? '' : undefined} className="tilt-pack pack-hit">
                          <button type="button" className="pack-click wheel-btn" onClick={sel ? tear : () => setKind(k)} aria-label={KINDS[k].name}>
                            <img src={`/brand/${KINDS[k].art}-closed.webp`} alt={KINDS[k].name} draggable={false} />
                          </button>
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
              <span data-tilt={phase === 'closed' ? '' : undefined} className="tilt-pack pack-hit">
                <button type="button" className="pack-click" onClick={tear} disabled={phase !== 'closed'} aria-label="Abrir sobre">
                  <img className="pk-open" src={`/brand/${art}-open.webp`} alt="" draggable={false} />
                  <img className="pk-closed" src={`/brand/${art}-closed.webp`} alt="Sobre" draggable={false} />
                  <img className="pk-strip" src={`/brand/${art}-closed.webp`} alt="" draggable={false} />
                  <i className="pk-cut" />
                </button>
              </span>
            </div>

            {wheel && (
              <div className="wheel-ui">
                <button type="button" className="btn alt sm" onClick={() => turn(-1)} aria-label="Anterior">‹</button>
                <div className="wheel-label"><b>{KINDS[kind].name}</b><small>{kind === 'legendary' ? `${me?.legendaryPacks} disponibles · ${KINDS.legendary.hint}` : `${me?.packs} disponibles`}</small></div>
                <button type="button" className="btn alt sm" onClick={() => turn(1)} aria-label="Siguiente">›</button>
              </div>
            )}
            {phase === 'closed' && counts.length > 1 && (
              <div className="bulk" role="radiogroup" aria-label="Cantidad de sobres">
                {counts.map((c) => <button key={c} type="button" role="radio" aria-checked={eff === c} className={`chip ${eff === c ? 'on' : ''}`} onClick={() => setCount(c)}>{c === avail && c > 1 && ![5, 10].includes(c) ? `Todos (${c})` : c === 1 ? '1 sobre' : `${c} sobres`}</button>)}
              </div>
            )}
            {phase === 'open' && drops && drops.length > SHOWN && !pickMain && <p className="muted center">Mostrando los {SHOWN} mejores de {drops.length} tazos.</p>}
            {err && <p className="err">{err}</p>}
            {phase === 'open' && demo && <p className="muted center">Iniciá sesión con Discord para conservarlos y recibir 3 sobres de bienvenida.</p>}
            <div className="row center">
              {phase === 'open' && !pickMain && drops && drops.length > SHOWN && <button className="btn" onClick={() => setAll(true)}>Ver todos ({drops.length})</button>}
              {phase === 'open' && !pickMain && left > 0 && <button className="btn big" onClick={another}>Abrir otro ({left} {left === 1 ? 'restante' : 'restantes'})</button>}
              {(phase === 'closed' || (phase === 'open' && !pickMain)) && <button className="btn alt" onClick={close}>Cerrar</button>}
            </div>
          </div>
          {all && drops && (
            <div className="modal" style={{ zIndex: 110 }} onClick={() => setAll(false)}>
              <div className="modal-card all-list" onClick={(e) => e.stopPropagation()}>
                <h3>Todos los tazos ({drops.length})</h3>
                <div className="tally">{tally.map(([r, k]) => <span key={r} className={`rank-pill r-${r}`}>{LABEL[r]} ×{k}</span>)}</div>
                <div className="all-grid">{grouped.map(({ t, n: k }) => <TazoCard key={t.defId} t={t} size={84} count={k} onClick={() => setZoom(t)} />)}</div>
                <div className="row center"><button className="btn alt" onClick={() => setAll(false)}>Cerrar</button></div>
              </div>
            </div>
          )}
          {zoom && <TazoDetail t={zoom} onClose={() => setZoom(null)} />}
        </div>
      )}
    </div>
  );
}
