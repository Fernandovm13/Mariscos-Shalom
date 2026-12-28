import { useState } from 'react';
import { X } from 'lucide-react';
import { toggleIngredientRpc } from '../lib/api';
import { playAlert } from '../lib/sound';
import type { Ingredient } from '../types/domain';

interface IngredientsModalProps {
  sessionToken: string;
  ingredients: Ingredient[];
  locationId?: string | null;
  locationName?: string | null;
  onChanged: () => Promise<void>;
  onClose: () => void;
}

export function IngredientsModal({
  sessionToken,
  ingredients,
  locationId,
  locationName,
  onChanged,
  onClose,
}: IngredientsModalProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function toggle(ing: Ingredient) {
    setBusyId(ing.id);
    setMessage(null);
    try {
      const res = await toggleIngredientRpc(sessionToken, ing.id, !ing.is_available, locationId);
      await onChanged();
      if (!res.is_available && res.alerted_orders > 0) {
        playAlert('warning');
        setMessage(`${ing.name} agotado. Se alertó a ${res.alerted_orders} pedido(s) activo(s).`);
      } else {
        setMessage(
          res.is_available ? `${ing.name} reactivado.` : `${ing.name} marcado como agotado.`,
        );
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Error al actualizar ingrediente.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white rounded-3xl shadow-2xl w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden">
        <div className="shrink-0 bg-shalom-obsidian text-white px-5 py-4 flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold">
              Ingredientes agotados{locationName ? ` · ${locationName}` : ''}
            </h2>
            <p className="text-xs text-shalom-cyan">Toca para agotar o reactivar al instante</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-3 flex-1">
          {message && (
            <div className="rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-sm px-3 py-2 font-medium">
              {message}
            </div>
          )}

          {ingredients.map((ing) => (
            <button
              key={ing.id}
              type="button"
              disabled={busyId === ing.id}
              onClick={() => void toggle(ing)}
              className={`w-full h-16 px-4 rounded-2xl border-2 flex items-center justify-between transition active:scale-[0.98] ${
                ing.is_available
                  ? 'bg-white border-slate-200 text-shalom-obsidian hover:border-shalom-cyan'
                  : 'bg-red-50 border-red-400 text-red-900'
              }`}
            >
              <span className="text-lg font-bold">{ing.name}</span>
              <span
                className={`px-3 py-1 rounded-full text-xs font-bold uppercase ${
                  ing.is_available
                    ? 'bg-shalom-lime-soft text-emerald-800'
                    : 'bg-red-600 text-white'
                }`}
              >
                {busyId === ing.id ? '...' : ing.is_available ? 'Disponible' : 'Agotado'}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
