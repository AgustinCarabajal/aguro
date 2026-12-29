import { useMe } from '../lib/session';
import { api } from '../lib/api';
import { PackOpener } from '../components/PackOpener';

export default function Profile() {
  const { me, loading } = useMe();
  if (loading) return null;
  if (!me) return <div className="card"><p>Iniciá sesión para ver tu perfil.</p><a className="btn" href="/api/auth/discord">Entrar con Discord</a></div>;
  const mins = me.nextInMs != null ? Math.ceil(me.nextInMs / 60000) : null;
  return (
    <div className="card profile">
      <div className="row">{me.avatar && <img className="avatar" src={me.avatar} alt="" />}<h2>{me.name}</h2></div>
      <p>🏆 Dorados: <b>{me.gold}</b> · 🥈 Plateados: <b>{me.silver}</b> · Casuales completas: <b>{me.casualCompleted}</b></p>
      {me.legendaryPacks > 0 && <p>✨ Sobres premium disponibles: <b>{me.legendaryPacks}</b></p>}
      <p>🎴 Sobres: <b>{me.packs}</b>/{me.cap} {mins != null ? `· próximo en ~${mins} min` : '· al tope'}</p>
      <div className="row wrap"><PackOpener /><button className="btn alt" onClick={async () => { await api('/auth/logout', { method: 'POST', body: {} }); location.href = '/'; }}>Cerrar sesión</button></div>
    </div>
  );
}
