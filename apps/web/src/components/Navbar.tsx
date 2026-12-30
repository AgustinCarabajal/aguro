import { useEffect, useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { useMe } from '../lib/session';
import { PearlIcon, type PearlIconName } from './PearlIcon';

const LINKS = [['/', 'Inicio'], ['/play', 'Jugar'], ['/collection', 'Colección'], ['/store', 'Tienda / Pase']] as const;

const fmt = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60, p = (n: number) => String(n).padStart(2, '0'); return h ? `${h}:${p(m)}:${p(x)}` : `${p(m)}:${p(x)}`; };

/** Cuenta regresiva al próximo sobre: parte de `nextInMs` (al momento de cargar `me`) y pide `me` de nuevo al llegar a 0. */
function PackTimer({ nextInMs, packs, pearl = false }: { nextInMs: number | null; packs: number; pearl?: boolean }) {
  const { refresh } = useMe();
  const [left, setLeft] = useState<number | null>(nextInMs);
  useEffect(() => {
    if (nextInMs == null) return setLeft(null);
    const end = Date.now() + nextInMs; setLeft(nextInMs);
    const id = setInterval(() => { const l = end - Date.now(); setLeft(l); if (l <= 0) { clearInterval(id); refresh(); } }, 500);
    return () => clearInterval(id);
  }, [nextInMs, packs, refresh]);
  if (left == null) return null;
  if (pearl) return <span className="pearl-resource pearl-resource--clock" title="Tiempo hasta tu próximo sobre"><PearlIcon name="clock" />{fmt(left)}</span>;
  return <span className="pack-timer" title="Tiempo hasta tu próximo sobre">⏱ {fmt(left)}</span>;
}

const PEARL_LINKS = [
  { to: '/', label: 'Inicio', icon: 'orbit' },
  { to: '/collection', label: 'Colección', icon: 'collection' },
  { to: '/play', label: 'Jugar', icon: 'arena' },
  { to: '/store', label: 'Tienda', icon: 'pass' },
] as const satisfies readonly { to: typeof LINKS[number][0]; label: string; icon: PearlIconName }[];

export function PearlNavbar() {
  const { me, loading } = useMe();
  const profile = me && (
    me.avatar ? <img src={me.avatar} alt="" width="36" height="36" /> : <b>{me.name.slice(0, 1).toUpperCase()}</b>
  );
  const mobileLink = ({ isActive }: { isActive: boolean }) => isActive ? 'pearl-dock-link is-current' : 'pearl-dock-link';
  return (
    <>
      <header className="pearl-header pearl-glass">
        <Link className="pearl-brand" to="/" aria-label="AGURO · Inicio"><img src="/brand/logo.webp" alt="AGURO" width="108" height="54" /></Link>
        <nav className="pearl-top-links" aria-label="Navegación principal">
          {[PEARL_LINKS[0], PEARL_LINKS[2], PEARL_LINKS[1], PEARL_LINKS[3]].map(({ to, label, icon }) => (
            <NavLink key={to} to={to} end={to === '/'}><PearlIcon name={icon} />{label}</NavLink>
          ))}
        </nav>
        <div className="pearl-resources">
          {me ? <>
            <Link to="/?open=1" className="pearl-resource pearl-resource--packs" aria-label={`Abrir sobres. ${me.packs} de ${me.cap} normales y ${me.legendaryPacks} premium`} title="Abrir sobres">
              <PearlIcon name="pack" /><b className="pearl-value" key={me.packs}>{me.packs}</b><span className="pearl-resource-cap">/{me.cap}</span>
              {me.legendaryPacks > 0 && <b className="pearl-resource-rare"><PearlIcon name="spark" /><span key={me.legendaryPacks} className="pearl-value">{me.legendaryPacks}</span></b>}
            </Link>
            <PackTimer nextInMs={me.nextInMs} packs={me.packs} pearl />
            <span className="pearl-resource pearl-resource--gold" title="Trofeos dorados"><PearlIcon name="medal" /><b className="pearl-value" key={me.gold}>{me.gold}</b></span>
            <span className="pearl-resource pearl-resource--silver" title="Trofeos plateados"><PearlIcon name="medal" /><b className="pearl-value" key={me.silver}>{me.silver}</b></span>
            <Link to="/profile" className="pearl-profile" aria-label="Perfil" title={me.name}>{profile}</Link>
          </> : <>
            <Link to="/?open=1" className="pearl-resource pearl-resource--packs" aria-label="Abrir sobre de prueba" title="Sobre de prueba"><PearlIcon name="pack" /><b>1</b></Link>
            {!loading && <a href="/api/auth/discord" className="pearl-resource pearl-login"><PearlIcon name="discord" /><span>Entrar<span className="pearl-login-full"> con Discord</span></span></a>}
            {!loading && import.meta.env.DEV && <details className="pearl-dev">
              <summary className="pearl-resource"><PearlIcon name="profile" /><span>Dev</span></summary>
              <div className="pearl-glass"><a href="/api/auth/dev?player=1">Jugador 1</a><a href="/api/auth/dev?player=2">Jugador 2</a></div>
            </details>}
          </>}
        </div>
      </header>
      <nav className="pearl-dock pearl-glass" aria-label="Navegación principal">
        {PEARL_LINKS.map(({ to, label, icon }) => (
          <NavLink key={to} to={to} end={to === '/'} className={mobileLink}>
            <span className={to === '/play' ? 'pearl-dock-orb' : undefined}><PearlIcon name={icon} /></span>
            <span>{label}</span>
          </NavLink>
        ))}
        {me
          ? <NavLink className={mobileLink} to="/profile"><span className="pearl-dock-avatar">{profile}</span><span>Perfil</span></NavLink>
          : <a className="pearl-dock-link" href="/api/auth/discord"><span><PearlIcon name="discord" /></span><span>Discord</span></a>}
      </nav>
    </>
  );
}

export function Navbar() {
  const { me } = useMe();
  return (
    <>
    <header className="nav">
      <NavLink to="/" className="brand" aria-label="Aguro"><img src="/brand/logo.webp" alt="Aguro" /></NavLink>
      <nav>{LINKS.map(([to, label]) => <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => (isActive ? 'on' : '')}>{label}</NavLink>)}</nav>
      <div className="nav-user">
        {me ? <>
          <Link to="/?open=1" className="nav-packs" title="Abrir sobres">🎴 {me.packs}/{me.cap}{me.legendaryPacks > 0 && <b className="leg"> ✨{me.legendaryPacks}</b>}</Link>
          <PackTimer nextInMs={me.nextInMs} packs={me.packs} />
          <span title="Trofeos dorados" className="gold nav-troph">🏆 {me.gold}</span><span title="Trofeos plateados" className="silver nav-troph">🥈 {me.silver}</span>
          <NavLink to="/profile" className="nav-avatar" title={`Perfil · ${me.name}`} aria-label="Perfil">
            {me.avatar ? <img src={me.avatar} alt="" /> : <span>{me.name.slice(0, 1).toUpperCase()}</span>}
          </NavLink>
        </> : <div className="auth-actions">
          <a className="btn" href="/api/auth/discord">Entrar con Discord</a>
          {import.meta.env.DEV && <>
            <a className="btn alt" href="/api/auth/dev?player=1">Jugador 1</a>
            <a className="btn alt" href="/api/auth/dev?player=2">Jugador 2</a>
          </>}
        </div>}
        <Link to="/?open=1" className="nav-packbtn" aria-label={`Abrir sobre (${me ? me.packs + me.legendaryPacks : 1})`}>
          <img src="/brand/booster-closed.webp" alt="" draggable={false} />{me && <b className={`badge-n ${me.packs + me.legendaryPacks ? '' : 'zero'}`}>{me.packs + me.legendaryPacks}</b>}
        </Link>
      </div>
    </header>
    <TabBar />
    </>
  );
}

const I = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round', width: 24, height: 24, viewBox: '0 0 24 24' } as const;
const tab = ({ isActive }: { isActive: boolean }) => `tab ${isActive ? 'on' : ''}`;

/** Barra inferior (solo mobile): Inicio · Colección · [Jugar] · Tienda · Perfil. Los sobres viven en el header. */
function TabBar() {
  const { me } = useMe();
  return (
    <nav className={`tabbar${!me && import.meta.env.DEV ? ' auth-tabs' : ''}`} aria-label="Navegación principal">
      <NavLink to="/" end className={tab}><svg {...I}><path d="M3 11.5 12 4l9 7.5" /><path d="M5.5 10v9.5h13V10" /></svg><span>Inicio</span></NavLink>
      <NavLink to="/collection" className={tab}><svg {...I}><rect x="4" y="6" width="11" height="14" rx="2" /><path d="M8 3.5h9a2 2 0 0 1 2 2V16" /></svg><span>Colección</span></NavLink>
      <NavLink to="/play" className={({ isActive }) => `tab tab-main ${isActive ? 'on' : ''}`} aria-label="Jugar">
        <span className="open-btn"><svg {...I} width={30} height={30}><path d="M6 8h12a3.5 3.5 0 0 1 3.4 4.3l-.9 4a2.2 2.2 0 0 1-3.8.9L15 15.5H9l-1.7 1.7a2.2 2.2 0 0 1-3.8-.9l-.9-4A3.5 3.5 0 0 1 6 8Z" /><path d="M8 10.5v3M6.5 12h3M16 11.2h.01M18 13h.01" /></svg></span>
        <span>Jugar</span>
      </NavLink>
      <NavLink to="/store" className={tab}><svg {...I}><path d="M5 8h14l-1 12H6L5 8Z" /><path d="M9 8V6.5a3 3 0 0 1 6 0V8" /></svg><span>Tienda</span></NavLink>
      {me ? (
        <NavLink to="/profile" className={tab} aria-label="Perfil">
          <span className="tab-avatar">{me.avatar ? <img src={me.avatar} alt="" /> : <i>{me.name.slice(0, 1).toUpperCase()}</i>}</span><span>Perfil</span>
        </NavLink>
      ) : (
        <>
          <a className="tab" href="/api/auth/discord"><svg {...I}><path d="M7 7.5c3.3-1.2 6.7-1.2 10 0l1.5 8c-2 1.6-3.5 2.2-5 2.5l-1-1.5h-1l-1 1.5c-1.5-.3-3-1-5-2.5l1.5-8Z" /><path d="M9 12h.01M15 12h.01" /></svg><span>Discord</span></a>
          {import.meta.env.DEV && <>
            <a className="tab" href="/api/auth/dev?player=1"><svg {...I}><circle cx="12" cy="8.5" r="3.8" /><path d="M4.5 20a7.5 7.5 0 0 1 15 0" /></svg><span>Jugador 1</span></a>
            <a className="tab" href="/api/auth/dev?player=2"><svg {...I}><circle cx="12" cy="8.5" r="3.8" /><path d="M4.5 20a7.5 7.5 0 0 1 15 0" /></svg><span>Jugador 2</span></a>
          </>}
        </>
      )}
    </nav>
  );
}
