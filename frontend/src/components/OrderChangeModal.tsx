import { useState } from 'react';
import { X } from 'lucide-react';
import { requestOrderChangeRpc, updateOrderStatusRpc } from '../lib/api';
import { formatFolio } from '../lib/format';
import type { OrderFull } from '../types/domain';

interface OrderChangeModalProps {
  sessionToken: string;
  order: OrderFull;
  mode: 'edit' | 'cancel';
  onChanged: () => Promise<void>;
  onClose: () => void;
}

export function OrderChangeModal({
  sessionToken,
  order,
  mode,
  onChanged,
  onClose,
}: OrderChangeModalProps) {
  const [text, setText] = useState(mode === 'edit' ? order.change_summary || '' : '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function handleSubmit() {
    if (!text.trim()) {
      setErr(mode === 'edit' ? 'Describe el cambio.' : 'Indica el motivo de cancelación.');
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      if (mode === 'edit') {
        await requestOrderChangeRpc(sessionToken, order.id, text);
      } else {
        await updateOrderStatusRpc(sessionToken, order.id, 'cancelado', text);
      }
      await onChanged();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'No se pudo completar la acción.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white rounded-3xl shadow-2xl w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden">
        <div
          className={`shrink-0 text-white px-5 py-4 flex items-center justify-between ${
            mode === 'cancel' ? 'bg-red-700' : 'bg-shalom-obsidian'
          }`}
        >
          <div>
            <h2 className="text-lg font-bold">
              {mode === 'edit' ? 'Solicitar cambio' : 'Cancelar comanda'} · {formatFolio(order.folio)}
            </h2>
            {mode === 'edit' && order.prep_status === 'en_preparacion' && (
              <p className="text-xs text-shalom-amber">
                Cocina recibirá alerta para confirmar el cambio
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
          {err && (
            <div className="rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm px-3 py-2">
              {err}
            </div>
          )}

          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={4}
            placeholder={
              mode === 'edit'
                ? 'Ej. Cambiar Tostiaguachile a salsa negra y sin pepino'
                : 'Ej. Cliente canceló el pedido'
            }
            className="w-full rounded-2xl border border-slate-300 p-3 text-sm focus:outline-none focus:ring-2 focus:ring-shalom-cyan"
          />

          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 h-12 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold"
            >
              Volver
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSubmit()}
              className={`flex-1 h-12 rounded-2xl text-white font-bold ${
                mode === 'cancel'
                  ? 'bg-red-600 hover:bg-red-700'
                  : 'bg-shalom-obsidian hover:bg-shalom-deep'
              }`}
            >
              {busy ? 'Guardando...' : mode === 'edit' ? 'Enviar cambio' : 'Confirmar cancelación'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
