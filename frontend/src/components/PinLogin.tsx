import { useEffect, useState } from 'react';
import { Delete, LogIn } from 'lucide-react';
import { generateUuid } from '../lib/format';
import { unlockAudio, playAlert } from '../lib/sound';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type { StaffSession } from '../types/domain';

const DEVICE_ID_KEY = 'shalom_device_id_v1';

function getOrCreateDeviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_ID_KEY);
    if (!id) {
      id = generateUuid();
      localStorage.setItem(DEVICE_ID_KEY, id);
    }
    return id;
  } catch {
    return 'default';
  }
}

interface PinLoginProps {
  onLogin: (session: StaffSession) => void;
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'] as const;

export function PinLogin({ onLogin }: PinLoginProps) {
  const [pin, setPin] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lockSeconds, setLockSeconds] = useState(0);

  // Cuenta regresiva visual cuando el dispositivo está bloqueado
  useEffect(() => {
    if (lockSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setLockSeconds((prev) => {
        if (prev <= 1) {
          setError(null);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockSeconds]);

  const isLocked = lockSeconds > 0;
  const formattedLockTime = `${String(Math.floor(lockSeconds / 60)).padStart(2, '0')}:${String(
    lockSeconds % 60,
  ).padStart(2, '0')}`;

  async function handleKey(key: string) {
    if (isLocked) return;
    await unlockAudio();
    setError(null);
    if (key === 'del') {
      setPin((prev) => prev.slice(0, -1));
      return;
    }
    if (key === '' || pin.length >= 6) return;
    setPin((prev) => prev + key);
  }

  async function handleSubmit() {
    if (isLocked) return;
    await unlockAudio();
    if (pin.length < 4) {
      setError('Ingresa al menos 4 dígitos.');
      return;
    }
    if (!isSupabaseConfigured || !supabase) {
      setError('Configura primero frontend/.env con tus llaves de Supabase.');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const { data, error: rpcError } = await supabase.rpc('login_with_pin', {
        p_pin: pin,
        p_device_id: getOrCreateDeviceId(),
      });
      if (rpcError) throw new Error(rpcError.message);

      const result = data as {
        ok?: boolean;
        locked?: boolean;
        wait_seconds?: number;
        error?: string;
        session_token?: string;
        user?: StaffSession['user'];
      };

      if (result.ok === false || !result.session_token || !result.user) {
        if (result.locked && result.wait_seconds) {
          setLockSeconds(result.wait_seconds);
        }
        setError(result.error || 'PIN incorrecto.');
        playAlert('warning');
        setPin('');
        return;
      }

      playAlert('new_order');
      onLogin({ session_token: result.session_token, user: result.user });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al validar PIN.');
      playAlert('warning');
      setPin('');
    } finally {
      setLoading(false);
    }
  }

  // Soporte de teclado físico para laptops / PC
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (loading) return;
      if (/^[0-9]$/.test(e.key)) {
        void handleKey(e.key);
      } else if (e.key === 'Backspace') {
        void handleKey('del');
      } else if (e.key === 'Enter' && pin.length >= 4) {
        void handleSubmit();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin, loading]);

  return (
    <div className="flex-1 w-full bg-gradient-to-br from-shalom-dark via-shalom-obsidian to-shalom-deep grid grid-cols-1 lg:grid-cols-2 min-h-0">
      {/* Panel izquierdo: Marca a pantalla completa en tablets grandes, laptops y TV */}
      <div className="hidden lg:flex relative flex-col items-center justify-center p-12 overflow-hidden border-r border-white/10">
        <div className="absolute -top-32 -left-32 w-96 h-96 rounded-full bg-shalom-cyan/15 blur-3xl pointer-events-none" />
        <div className="absolute -bottom-32 -right-32 w-96 h-96 rounded-full bg-shalom-orange/10 blur-3xl pointer-events-none" />

        <div className="relative z-10 flex flex-col items-center text-center max-w-md space-y-6">
          <img
            src="/logo-shalom.jpg"
            alt="Aguachiles y Mariscos Shalom"
            className="w-56 h-56 xl:w-64 xl:h-64 rounded-3xl object-cover shadow-2xl ring-2 ring-shalom-cyan/40"
          />
          <div className="space-y-2">
            <h1 className="text-4xl xl:text-5xl font-black text-white tracking-tight">
              Mariscos Shalom
            </h1>
            <p className="text-base xl:text-lg text-shalom-cyan font-medium">
              Comandas digitales en tiempo real
            </p>
          </div>
          <div className="flex items-center gap-2.5 text-xs font-bold uppercase tracking-wider text-white/80">
            <span className="px-3 py-1.5 rounded-full bg-white/10 border border-white/15">
              Barra y caja
            </span>
            <span className="px-3 py-1.5 rounded-full bg-white/10 border border-white/15">
              Mesero
            </span>
            <span className="px-3 py-1.5 rounded-full bg-white/10 border border-white/15">
              Cocina
            </span>
          </div>
        </div>
      </div>

      {/* Panel principal / derecho: Terminal de PIN sin "caja flotante" */}
      <div className="flex flex-col items-center justify-center px-5 py-6 sm:px-10 sm:py-8 safe-pb-lg">
        <div className="w-full max-w-sm md:max-w-md flex flex-col gap-5 sm:gap-6">
          {/* Logo compacto en celular / tablet vertical */}
          <div className="flex flex-col items-center text-center space-y-2 lg:space-y-1">
            <img
              src="/logo-shalom.jpg"
              alt="Aguachiles y Mariscos Shalom"
              className="lg:hidden w-24 h-24 sm:w-28 sm:h-28 rounded-2xl object-cover shadow-xl ring-2 ring-shalom-cyan/50"
            />
            <h2 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
              <span className="lg:hidden">Mariscos Shalom</span>
              <span className="hidden lg:inline">Iniciar turno</span>
            </h2>
            <p className="text-sm sm:text-base text-shalom-cyan/90 font-medium">
              Ingresa tu PIN para comenzar
            </p>
          </div>

          {/* Indicador de dígitos */}
          <div className="h-14 sm:h-16 rounded-2xl bg-white/10 border border-white/20 backdrop-blur-sm flex items-center justify-center gap-3.5">
            {pin.length === 0 ? (
              <span className="text-white/40 text-lg tracking-[0.55em]">••••</span>
            ) : (
              Array.from({ length: pin.length }).map((_, idx) => (
                <span
                  key={idx}
                  className="w-4 h-4 rounded-full bg-shalom-cyan shadow-[0_0_12px_rgba(12,182,224,0.8)]"
                />
              ))
            )}
          </div>

          {(error || isLocked) && (
            <div className="rounded-xl bg-red-500/20 border border-red-400/50 text-red-100 text-sm px-3.5 py-2.5 text-center font-semibold space-y-1">
              <p>{error || 'Demasiados intentos fallidos.'}</p>
              {isLocked && (
                <p className="font-mono text-base font-extrabold text-shalom-amber">
                  Intenta de nuevo en {formattedLockTime}
                </p>
              )}
            </div>
          )}

          {/* Teclado táctil fluido a ancho completo */}
          <div className="grid grid-cols-3 gap-3 sm:gap-3.5">
            {KEYS.map((key, idx) =>
              key === '' ? (
                <div key={idx} />
              ) : (
                <button
                  key={key}
                  type="button"
                  disabled={loading || isLocked}
                  onClick={() => void handleKey(key)}
                  className="h-16 sm:h-[72px] rounded-2xl bg-white/10 hover:bg-white/20 disabled:opacity-40 active:bg-shalom-cyan/30 active:scale-95 transition border border-white/15 text-2xl sm:text-3xl font-bold text-white flex items-center justify-center"
                >
                  {key === 'del' ? <Delete className="w-7 h-7 text-shalom-orange" /> : key}
                </button>
              ),
            )}
          </div>

          <button
            type="button"
            disabled={loading || isLocked || pin.length < 4}
            onClick={() => void handleSubmit()}
            className="w-full h-14 sm:h-16 rounded-2xl bg-shalom-cyan hover:bg-shalom-cyan-dark disabled:bg-white/15 disabled:text-white/40 text-shalom-dark text-lg sm:text-xl font-black flex items-center justify-center gap-2 transition active:scale-[0.98] shadow-lg"
          >
            <LogIn className="w-5 h-5" />
            <span>
              {isLocked ? `Bloqueado (${formattedLockTime})` : loading ? 'Verificando...' : 'Entrar'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
