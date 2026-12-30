import type { Rarity, TazoView } from '@aguro/shared';
import type { DragEventHandler, ReactNode } from 'react';

const LABEL: Record<Rarity, string> = { common: 'Común', uncommon: 'Poco común', rare: 'Raro', epic: 'Épico', legendary: 'Legendario', mythic: 'Mítico' };

/**
 * Rareza y cosmético son capas distintas: el aro `.ring` es SIEMPRE el de rareza (mítico = perlado holográfico animado);
 * el marco comprado (`frame`) se dibuja por fuera como overlay y nunca lo oculta. Además la etiqueta de rango
 * va como texto, para que la rareza real se lea aunque el marco sea muy vistoso (tarjetas de apuesta).
 */
export function TazoCard({ t, frame, size = 112, selected, onClick, badge, count, draggable, dragFaceOnly, onDragStart, onDragEnd, pearl = false, className = '' }: {
  t: TazoView; frame?: string | null; size?: number; selected?: boolean; onClick?: () => void; badge?: ReactNode;
  count?: number; draggable?: boolean; dragFaceOnly?: boolean; onDragStart?: DragEventHandler<HTMLButtonElement>; onDragEnd?: DragEventHandler<HTMLButtonElement>; pearl?: boolean; className?: string;
}) {
  return (
    <button type="button" className={`tazo r-${t.rarity} ${selected ? 'sel' : ''}${pearl ? ' pearl-tazo' : ''} ${className}`} onClick={onClick} disabled={!onClick} draggable={dragFaceOnly ? undefined : draggable} onDragStart={onDragStart} onDragEnd={onDragEnd} title={`${t.name}${t.series ? ' · ' + t.series : ''} · ${LABEL[t.rarity]}`}>
      <span data-tilt={pearl ? undefined : ''} className={`frame ${frame ? 'f-' + frame : ''}`} style={{ width: size, height: pearl ? undefined : size }}>
        <span className="ring" draggable={dragFaceOnly && draggable ? true : undefined}><img src={t.imageUrl} alt={t.name} width={size} height={size} loading="lazy" decoding="async" draggable={false} />{!pearl && <i className="fx" aria-hidden />}</span>
        {badge && <span className="badge">{badge}</span>}
        {count != null && count > 1 && <span className="count-badge" title={`Tenés ${count} repetidos`}>×{count}</span>}
      </span>
      <span className="tname">{t.name}</span>
      <span className={`rank-pill r-${t.rarity}`}>{LABEL[t.rarity]}</span>
    </button>
  );
}
