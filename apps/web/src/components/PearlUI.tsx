import type { CSSProperties, ReactNode } from 'react';
import { PearlIcon, type PearlIconName } from './PearlIcon';

export function PearlPageTitle({ title, children }: { title: string; children?: ReactNode }) {
  return <header className="pearl-page-title"><h1>{title}</h1>{children}</header>;
}

export function PearlSectionTitle({ id, icon, children }: { id: string; icon: PearlIconName; children: ReactNode }) {
  return <header className="pearl-section-heading"><span className="pearl-section-icon"><PearlIcon name={icon} /></span><h2 id={id}>{children}</h2></header>;
}

export function PearlEmpty({ icon, children }: { icon: PearlIconName; children: ReactNode }) {
  return <div className="pearl-empty"><PearlIcon name={icon} /><p>{children}</p></div>;
}

export function PearlMeter({ label, value, max }: { label: string; value: number; max: number }) {
  const fill = Math.min(1, Math.max(0, value / Math.max(max, 1)));
  return <div className="pearl-progress" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.min(value, max)}>
    <span style={{ '--pearl-progress': fill } as CSSProperties} />
  </div>;
}
