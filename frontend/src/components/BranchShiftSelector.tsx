import { useState } from 'react';
import { LogOut, MapPin } from 'lucide-react';
import type { LocationInfo, StaffSession } from '../types/domain';

interface BranchShiftSelectorProps {
  title: string;
  session: StaffSession;
  locations: LocationInfo[];
  activeLocation: LocationInfo | null;
  busy?: boolean;
  error?: string | null;
  onConfirm: (locationId: string) => void;
  onLogout: () => void;
}

export function BranchShiftSelector({
  title,
  session,
  locations,
  activeLocation,
  busy = false,
  error = null,
  onConfirm,
  onLogout,
}: BranchShiftSelectorProps) {
  const [selectedLocId, setSelectedLocId] = useState<string>(
    activeLocation?.id || session.user.current_location_id || locations[0]?.id || '',
  );

  const chosenId = selectedLocId || activeLocation?.id || locations[0]?.id || '';
  const chosenLoc = locations.find((l) => l.id === chosenId) || activeLocation;

  return (
    <div className="flex-1 flex flex-col bg-shalom-surface min-h-0">
      <header className="sticky top-0 z-20 shrink-0 bg-shalom-obsidian text-white px-3 sm:px-4 py-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src="/logo-shalom.jpg"
            alt="Shalom"
            className="w-9 h-9 rounded-lg object-cover ring-1 ring-shalom-cyan/50 shrink-0"
          />
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-extrabold leading-tight truncate">{title}</h1>
            <p className="text-[11px] text-shalom-cyan font-medium truncate">
              Bienvenido, <strong className="text-white">{session.user.name}</strong>
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="h-9 px-3 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold flex items-center gap-1 shrink-0"
          title="Salir"
        >
          <LogOut className="w-4 h-4" />
          <span>Salir</span>
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md bg-white rounded-3xl border border-slate-200 shadow-lg p-6 space-y-5">
          <div className="text-center space-y-1">
            <div className="mx-auto w-12 h-12 rounded-2xl bg-sky-50 border border-shalom-cyan/40 flex items-center justify-center text-shalom-cyan-dark">
              <MapPin className="w-6 h-6" />
            </div>
            <h2 className="text-2xl font-black text-shalom-obsidian pt-1">
              ¿Dónde trabajas hoy?
            </h2>
            <p className="text-sm text-slate-500">
              Elige tu sucursal antes de iniciar turno.
            </p>
          </div>

          {error && (
            <div className="rounded-xl bg-red-50 border border-red-300 text-red-800 px-3.5 py-2.5 text-sm font-semibold text-center">
              {error}
            </div>
          )}

          <div className="space-y-2.5">
            {locations.map((loc) => {
              const selected = chosenId === loc.id;
              return (
                <button
                  key={loc.id}
                  type="button"
                  disabled={busy}
                  onClick={() => setSelectedLocId(loc.id)}
                  className={`w-full h-16 px-4 rounded-2xl border-2 text-left flex items-center justify-between transition active:scale-[0.99] ${
                    selected
                      ? 'bg-shalom-obsidian border-shalom-obsidian text-white shadow-md'
                      : 'bg-shalom-surface border-slate-200 text-shalom-obsidian hover:border-shalom-cyan'
                  }`}
                >
                  <div>
                    <p className="text-lg font-extrabold leading-tight">{loc.name}</p>
                    <p
                      className={`text-xs font-medium ${
                        selected ? 'text-shalom-cyan' : 'text-slate-500'
                      }`}
                    >
                      {loc.is_express ? 'Puesto express' : 'Sucursal principal'}
                    </p>
                  </div>
                  <span
                    className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${
                      selected ? 'border-shalom-cyan bg-shalom-cyan' : 'border-slate-300'
                    }`}
                  >
                    {selected && <span className="w-2 h-2 rounded-full bg-shalom-obsidian" />}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={busy || !chosenId}
            onClick={() => onConfirm(chosenId)}
            className="w-full h-14 rounded-2xl bg-shalom-cyan hover:bg-shalom-cyan-dark disabled:opacity-60 text-shalom-dark font-black text-base shadow-md transition active:scale-[0.99]"
          >
            {busy
              ? 'Iniciando turno...'
              : chosenLoc
                ? `Iniciar turno en ${chosenLoc.name}`
                : 'Iniciar turno'}
          </button>
        </div>
      </main>
    </div>
  );
}
