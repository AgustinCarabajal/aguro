import { lazy, Suspense } from 'react';
import { Route, Routes, useMatch } from 'react-router-dom';
import { Navbar, PearlNavbar } from './components/Navbar';
import Home from './views/Home';
import Play from './views/Play';
import Collection from './views/Collection';
import Store from './views/Store';
import Profile from './views/Profile';
import './views/pearl-sections.css';

const Duel = lazy(() => import('./views/Duel'));
const DevArena = import.meta.env.DEV ? lazy(() => import('./views/DevArena')) : null; // arrastra Phaser: solo se descarga al entrar a un duelo

export default function App() {
  const home = useMatch('/');
  const play = useMatch('/play');
  const collection = useMatch('/collection');
  const store = useMatch('/store');
  const duel = useMatch('/duel/:id');
  const pearl = home || play || collection || store;
  return (
    <>
      {pearl || duel ? <PearlNavbar /> : <Navbar />}
      <main className={pearl ? 'page pearl-page' : duel ? 'page pvp-page' : 'page'}>
        <Suspense fallback={<p className="muted">Cargando arena…</p>}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/play" element={<Play />} />
            <Route path="/duel/:id" element={<Duel />} />
            <Route path="/collection" element={<Collection />} />
            <Route path="/store" element={<Store />} />
            <Route path="/profile" element={<Profile />} />
            {DevArena && <Route path="/dev/arena" element={<DevArena />} />}
          </Routes>
        </Suspense>
      </main>
    </>
  );
}
