import { Wifi, WifiOff, AlertTriangle } from 'lucide-react';

interface ConnectionBannerProps {
  isOnline: boolean;
  isConfigured: boolean;
}

export function ConnectionBanner({ isOnline, isConfigured }: ConnectionBannerProps) {
  if (!isConfigured) {
    return (
      <div className="bg-amber-500 text-amber-950 px-4 py-2 text-sm font-medium flex items-center justify-center gap-2 text-center">
        <AlertTriangle className="w-4 h-4 shrink-0" />
        <span>
          Supabase no configurado. Agrega <code className="font-mono bg-amber-400/60 px-1 rounded">VITE_SUPABASE_URL</code> y{' '}
          <code className="font-mono bg-amber-400/60 px-1 rounded">VITE_SUPABASE_ANON_KEY</code> en{' '}
          <code className="font-mono bg-amber-400/60 px-1 rounded">frontend/.env</code>.
        </span>
      </div>
    );
  }

  if (!isOnline) {
    return (
      <div className="bg-red-600 text-white px-4 py-2 text-sm font-semibold flex items-center justify-center gap-2">
        <WifiOff className="w-4 h-4 shrink-0" />
        <span>Sin conexión a internet. Los pedidos no se enviarán hasta reconectar.</span>
      </div>
    );
  }

  return (
    <div className="bg-shalom-dark text-shalom-cyan px-4 py-1 text-xs font-medium flex items-center justify-center gap-1.5">
      <Wifi className="w-3.5 h-3.5" />
      <span>Conectado en tiempo real</span>
    </div>
  );
}
