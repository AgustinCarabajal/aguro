import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from './api';

export interface Me { id: string; name: string; avatar: string | null; silver: number; gold: number; casualCompleted: number; needsMain: boolean; packs: number; legendaryPacks: number; cap: number; nextInMs: number | null }
const Ctx = createContext<{ me: Me | null; loading: boolean; refresh(): Promise<void> }>({ me: null, loading: true, refresh: async () => {} });
export const useMe = () => useContext(Ctx);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null), [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => { setMe((await api<{ user: Me | null }>('/me')).user); setLoading(false); }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  return <Ctx.Provider value={{ me, loading, refresh }}>{children}</Ctx.Provider>;
}
