import { useEffect, useState } from 'react';
import type { Rarity, TazoView } from '@aguro/shared';

const LABEL: Record<Rarity, string> = { common: 'Común', uncommon: 'Poco común', rare: 'Raro', epic: 'Épico', legendary: 'Legendario', mythic: 'Mítico' };
/** Filtros y efectos de prueba para la imagen (solo visuales, en el detalle). */
const IMAGE_FX = [
  { id: 'none', label: 'Normal' },
  { id: 'manga', label: 'Manga B/N' },
  { id: 'rays', label: 'Manga rayos' },
  { id: 'burst', label: 'Sunburst negro' },
  { id: 'comic', label: 'Cómic' },
  { id: 'sepia', label: 'Sepia' },
  { id: 'duo', label: 'Duotono' },
  { id: 'neon', label: 'Neón' },
  { id: 'negative', label: 'Negativo' },
  { id: 'glitch', label: 'Glitch' },
] as const;
const fmt = (n: number) => n.toLocaleString('es-AR');

/**
 * Ficha de un tazo: su personaje, imagen grande y toda la info del dataset. Los legendarios y míticos llevan sunburst giratorio detrás.
 * `actions` son botones opcionales (p. ej. "Usar como principal", "Agregar a la torre"). Se cierra tocando afuera o con Esc.
 */
export function TazoDetail({ t, onClose, actions, count, pearl = false }: { t: TazoView; onClose: () => void; count?: number; pearl?: boolean; actions?: { label: string; onClick: () => void; disabled?: boolean; alt?: boolean }[] }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  const [fx, setFx] = useState<(typeof IMAGE_FX)[number]['id']>('none');
  const m = t.meta, sun = pearl ? null : t.rarity === 'mythic' ? 'sun-mythic' : t.rarity === 'legendary' ? 'sun-legendary' : null;
  return (
    <div className="td-back" onClick={(e) => { e.stopPropagation(); onClose(); }}>
      {sun && <div className={`pack-sun ${sun}`} />}
      <div className={`td-card r-${t.rarity}${pearl ? ' pearl-detail pearl-glass' : ''}`} onClick={(e) => e.stopPropagation()} role="dialog" aria-label={t.name}>
        <button type="button" className="td-x" onClick={onClose} aria-label="Cerrar">×</button>
        <div className="td-media">
          <div className={`td-img td-fx-${fx}`} data-tilt><img src={t.imageUrl} alt={t.name} draggable={false} /><i className="td-fxlayer" aria-hidden /><i className="fx" aria-hidden /><i className="tube" aria-hidden /></div>
          <div className="td-fx-picker" role="group" aria-label="Filtros de imagen">
            {IMAGE_FX.map(o => <button key={o.id} type="button" className="td-fx-chip" aria-pressed={fx === o.id} onClick={() => setFx(o.id)}>{o.label}</button>)}
          </div>
        </div>
        <div className="td-body">
          <span className={`rank-pill r-${t.rarity}`}>{LABEL[t.rarity]}</span>
          <h3>{t.name}{count != null && count > 1 && <span className="td-count"> ×{count}</span>}</h3>
          {m?.kanji && <div className="td-kanji">{m.kanji}</div>}
          {t.series && <div className="td-series">{t.series}</div>}
          <dl className="td-facts">
            {m?.favorites != null && <><dt>Favoritos</dt><dd>♥ {fmt(m.favorites)}</dd></>}
            {!!m?.appearances?.length && <><dt>Aparece en</dt><dd>{m.appearances.join(' · ')}</dd></>}
          </dl>
          {m?.about && <p className="td-about">{m.about}{m.about.length >= 500 ? '…' : ''}</p>}
          <div className="row wrap">
            {actions?.map((a) => <button key={a.label} type="button" className={pearl ? `pearl-button pearl-button--compact${a.alt ? '' : ' pearl-button--solid'}` : `btn ${a.alt ? 'alt' : ''}`} onClick={a.onClick} disabled={a.disabled}>{a.label}</button>)}
            {m?.url && <a className={pearl ? 'pearl-button pearl-button--compact' : 'btn alt sm'} href={m.url} target="_blank" rel="noreferrer">Ver en MyAnimeList</a>}
          </div>
        </div>
      </div>
    </div>
  );
}
