import { useEffect, useState } from 'react';
import { configured } from './lib/supabase';
import Home from './pages/Home';
import Host from './pages/Host';
import Player from './pages/Player';
import Stage from './pages/Stage';


export default function App() {
  const [path, setPath] = useState(window.location.pathname);
  useEffect(() => {
    const onPop = () => setPath(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  if (!configured) {
    return (
      <div className="page narrow">
        <div className="card">
          <h2>설정이 필요해요</h2>
          <p className="muted">Vercel 환경변수에 <code>VITE_SUPABASE_URL</code>, <code>VITE_SUPABASE_ANON_KEY</code>를 넣고 다시 배포해 주세요.</p>
        </div>
      </div>
    );
  }

  const host = path.match(/^\/host\/([A-Za-z0-9]+)\/?$/);
  if (host) return <Host roomId={host[1].toUpperCase()} />;
  const stage = path.match(/^\/stage\/([A-Za-z0-9]+)\/?$/);
  if (stage) return <Stage roomId={stage[1].toUpperCase()} />;
  const player = path.match(/^\/r\/([A-Za-z0-9]+)\/?$/);
  if (player) return <Player roomId={player[1].toUpperCase()} />;
  if (/^\/rooms\/?$/.test(path)) return <Home view="rooms" />;
  if (/^\/new\/?$/.test(path)) return <Home view="new" />;
  return <Home />;
}
