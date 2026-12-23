import { useEffect, useState } from 'react';
import { BarraView } from './components/BarraView';
import { CocinaView } from './components/CocinaView';
import { ConnectionBanner } from './components/ConnectionBanner';
import { MeseroView } from './components/MeseroView';
import { PinLogin } from './components/PinLogin';
import { useRestaurantData } from './hooks/useRestaurantData';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import type { StaffSession } from './types/domain';

const SESSION_KEY = 'shalom_session_v1';

function loadSession(): StaffSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as StaffSession) : null;
  } catch {
    return null;
  }
}

export function App() {
  const [session, setSession] = useState<StaffSession | null>(() => loadSession());
  const [isOnline, setIsOnline] = useState<boolean>(() => navigator.onLine);

  const {
    catalog,
    orders,
    openAccounts,
    kitchenOrders,
    activeCooks,
    loading,
    error,
    refreshAll,
  } = useRestaurantData(session);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  function handleLogin(nextSession: StaffSession) {
    localStorage.setItem(SESSION_KEY, JSON.stringify(nextSession));
    setSession(nextSession);
  }

  function handleShiftChanged(onShift: boolean) {
    if (!session) return;
    const updated: StaffSession = {
      ...session,
      user: { ...session.user, on_shift: onShift },
    };
    localStorage.setItem(SESSION_KEY, JSON.stringify(updated));
    setSession(updated);
  }

  async function handleLogout() {
    if (session && supabase) {
      await supabase.rpc('logout_session', { p_session_token: session.session_token });
    }
    localStorage.removeItem(SESSION_KEY);
    setSession(null);
  }

  return (
    <div className="min-h-[100dvh] bg-shalom-surface flex flex-col">
      <ConnectionBanner isOnline={isOnline} isConfigured={isSupabaseConfigured} />

      {!session ? (
        <PinLogin onLogin={handleLogin} />
      ) : (
        <>
          {error && (
            <div className="bg-red-100 border-b border-red-300 text-red-800 px-4 py-2 text-sm font-semibold text-center">
              {error}
            </div>
          )}

          {loading && !catalog ? (
            <div className="flex-1 flex items-center justify-center p-10 text-shalom-obsidian font-bold">
              Cargando comandas...
            </div>
          ) : session.user.role === 'cocina' ? (
            <CocinaView
              session={session}
              catalog={catalog}
              kitchenOrders={kitchenOrders}
              activeCooks={activeCooks}
              onShiftChanged={handleShiftChanged}
              onRefresh={refreshAll}
              onLogout={() => void handleLogout()}
            />
          ) : session.user.role === 'mesero' ? (
            <MeseroView
              session={session}
              catalog={catalog}
              orders={orders}
              openAccounts={openAccounts}
              onRefresh={refreshAll}
              onLogout={() => void handleLogout()}
            />
          ) : (
            <BarraView
              session={session}
              catalog={catalog}
              orders={orders}
              openAccounts={openAccounts}
              onRefresh={refreshAll}
              onLogout={() => void handleLogout()}
            />
          )}
        </>
      )}
    </div>
  );
}

export default App;
