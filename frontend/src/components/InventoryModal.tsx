import { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Save, X } from 'lucide-react';
import { fetchInventory, saveInventoryEntriesRpc } from '../lib/api';
import { todayIsoDate } from '../lib/format';
import type { InventoryItem } from '../types/domain';

interface InventoryModalProps {
  sessionToken: string;
  locationId?: string | null;
  locationName?: string | null;
  onClose: () => void;
}

export function InventoryModal({
  sessionToken,
  locationId,
  locationName,
  onClose,
}: InventoryModalProps) {
  const [date, setDate] = useState(todayIsoDate());
  const [tab, setTab] = useState<'opening' | 'closing' | 'summary'>('opening');
  const [activeCat, setActiveCat] = useState<string>('Mariscos');
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [openingDraft, setOpeningDraft] = useState<Record<string, string>>({});
  const [closingDraft, setClosingDraft] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  async function load(targetDate: string) {
    setLoading(true);
    setMsg(null);
    try {
      const data = await fetchInventory(targetDate, locationId);
      setItems(data.items);
      const openMap: Record<string, string> = {};
      const closeMap: Record<string, string> = {};
      for (const r of data.records) {
        if (r.opening_qty !== null) openMap[r.item_id] = String(r.opening_qty);
        if (r.closing_qty !== null) closeMap[r.item_id] = String(r.closing_qty);
      }
      setOpeningDraft(openMap);
      setClosingDraft(closeMap);
    } catch (err) {
      setMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'No se pudo cargar el inventario.',
      });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load(date);
  }, [date, locationId]);

  const categories = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const it of items) {
      if (!seen.has(it.category)) {
        seen.add(it.category);
        list.push(it.category);
      }
    }
    return list;
  }, [items]);

  const visibleItems = useMemo(
    () => items.filter((it) => activeCat === 'Todas' || it.category === activeCat),
    [items, activeCat],
  );

  async function handleSave() {
    if (tab === 'summary') return;
    setSaving(true);
    setMsg(null);
    try {
      const draft = tab === 'opening' ? openingDraft : closingDraft;
      const entries = visibleItems.map((it) => ({
        item_id: it.id,
        qty: draft[it.id] ?? '',
      }));
      await saveInventoryEntriesRpc({
        sessionToken,
        date,
        mode: tab,
        locationId,
        entries,
      });
      setMsg({
        type: 'ok',
        text:
          tab === 'opening'
            ? `Apertura guardada (${activeCat}).`
            : `Cierre guardado (${activeCat}).`,
      });
    } catch (err) {
      setMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error al guardar inventario.',
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl w-full max-w-3xl max-h-[92dvh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="shrink-0 bg-shalom-obsidian text-white px-5 py-4 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-xl font-extrabold">
              Inventario del día{locationName ? ` · ${locationName}` : ''}
            </h2>
            <p className="text-xs text-shalom-cyan">
              Consulta cualquier fecha · apertura, cierre y consumo
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Selector de fecha / calendario + actualizar */}
        <div className="shrink-0 px-4 sm:px-5 py-3 bg-white border-b border-slate-200 flex items-center gap-2.5">
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="flex-1 h-10 rounded-xl border border-slate-300 px-3 text-sm font-semibold text-shalom-obsidian"
          />
          <button
            type="button"
            onClick={() => void load(date)}
            className="h-10 px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Actualizar
          </button>
        </div>

        {/* Pestañas */}
        <div className="shrink-0 px-4 sm:px-5 pt-2.5 flex flex-wrap gap-2 border-b border-slate-200 bg-shalom-surface">
          {(
            [
              ['opening', 'Apertura (Inicio)'],
              ['closing', 'Cierre (Fin)'],
              ['summary', 'Resumen y consumo'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setTab(id);
                setMsg(null);
              }}
              className={`px-3.5 py-2 text-xs sm:text-sm font-extrabold rounded-t-xl border-b-2 transition ${
                tab === id
                  ? 'bg-white border-shalom-cyan text-shalom-obsidian'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Filtros de categoría */}
        {categories.length > 0 && (
          <div className="shrink-0 px-4 sm:px-5 py-2.5 border-b border-slate-100 bg-white flex flex-wrap gap-1.5">
            {['Todas', ...categories].map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  setActiveCat(cat);
                  setMsg(null);
                }}
                className={`h-8 px-3 rounded-full text-xs font-bold border transition ${
                  activeCat === cat
                    ? 'bg-shalom-obsidian text-white border-shalom-obsidian'
                    : 'bg-shalom-surface text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        )}

        {/* Contenido */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-3 flex-1 bg-shalom-surface/40">
          {msg && (
            <div
              className={`rounded-xl px-3.5 py-2 text-sm font-semibold border ${
                msg.type === 'ok'
                  ? 'bg-shalom-lime-soft border-shalom-lime text-emerald-950'
                  : 'bg-red-50 border-red-200 text-red-700'
              }`}
            >
              {msg.text}
            </div>
          )}

          {loading ? (
            <div className="py-12 text-center text-slate-500 text-sm">Cargando inventario...</div>
          ) : items.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-6 text-center text-sm text-slate-500">
              No hay productos de inventario aún. Ejecuta la migración{' '}
              <code className="font-mono text-xs bg-slate-100 px-1 rounded">003_inventory.sql</code>{' '}
              en Supabase.
            </div>
          ) : tab === 'summary' ? (
            <div className="rounded-2xl border border-slate-200 overflow-x-auto bg-white">
              <table className="w-full text-sm text-left min-w-[420px]">
                <thead className="bg-shalom-surface text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-3.5 py-2.5">Producto</th>
                    <th className="px-3 py-2.5 text-right">Inicio</th>
                    <th className="px-3 py-2.5 text-right">Fin</th>
                    <th className="px-3 py-2.5 text-right">Consumo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleItems.map((it) => {
                    const oRaw = openingDraft[it.id] ?? '';
                    const cRaw = closingDraft[it.id] ?? '';
                    const oVal = oRaw === '' ? NaN : Number(oRaw);
                    const cVal = cRaw === '' ? NaN : Number(cRaw);
                    const diff =
                      !Number.isNaN(oVal) && !Number.isNaN(cVal)
                        ? (oVal - cVal).toFixed(2).replace(/\.?0+$/, '')
                        : null;
                    return (
                      <tr key={it.id}>
                        <td className="px-3.5 py-2.5">
                          <p className="font-bold text-shalom-obsidian">{it.name}</p>
                          <p className="text-[11px] text-slate-400">
                            {it.category} · {it.unit}
                          </p>
                        </td>
                        <td className="px-3 py-2.5 text-right font-semibold">
                          {oRaw !== '' ? oRaw : '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-semibold">
                          {cRaw !== '' ? cRaw : '—'}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-extrabold ${
                            diff !== null ? 'text-shalom-orange' : 'text-slate-300'
                          }`}
                        >
                          {diff !== null ? `${diff} ${it.unit}` : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-slate-600 px-0.5">
                {tab === 'opening'
                  ? 'Registra con cuánto producto abre la barra fría en esta fecha.'
                  : 'Registra cuánto producto sobró al cierre para calcular el consumo.'}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {visibleItems.map((it) => {
                  const value =
                    tab === 'opening' ? openingDraft[it.id] ?? '' : closingDraft[it.id] ?? '';
                  const openedWith = openingDraft[it.id] ?? '';
                  return (
                    <div
                      key={it.id}
                      className="px-3.5 py-2.5 rounded-2xl border border-slate-200 bg-white flex items-center justify-between gap-2.5"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-shalom-obsidian text-sm truncate">{it.name}</p>
                        <p className="text-[11px] text-slate-500">
                          {it.unit}
                          {tab === 'closing' && openedWith !== ''
                            ? ` · Abrió: ${openedWith}`
                            : ''}
                        </p>
                      </div>
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        value={value}
                        onChange={(e) => {
                          const v = e.target.value;
                          if (tab === 'opening') {
                            setOpeningDraft((prev) => ({ ...prev, [it.id]: v }));
                          } else {
                            setClosingDraft((prev) => ({ ...prev, [it.id]: v }));
                          }
                        }}
                        placeholder="0"
                        className="w-24 h-10 rounded-xl border border-slate-300 px-2.5 text-right font-extrabold text-shalom-obsidian shrink-0 focus:outline-none focus:ring-2 focus:ring-shalom-cyan"
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 p-4 border-t border-slate-200 bg-white safe-pb flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-11 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-bold"
          >
            Cerrar
          </button>
          {tab !== 'summary' && items.length > 0 && (
            <button
              type="button"
              disabled={saving || loading}
              onClick={() => void handleSave()}
              className="h-11 px-5 rounded-xl bg-shalom-obsidian hover:bg-shalom-deep disabled:bg-slate-300 text-white text-sm font-extrabold flex items-center gap-1.5"
            >
              <Save className="w-4 h-4 text-shalom-cyan" />
              <span>
                {saving
                  ? 'Guardando...'
                  : tab === 'opening'
                    ? 'Guardar apertura'
                    : 'Guardar cierre'}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
