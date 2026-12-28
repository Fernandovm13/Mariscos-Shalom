import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ChevronRight, RefreshCw, X } from 'lucide-react';
import {
  fetchCashCutDetails,
  fetchDailyCashCutRpc,
  type CashCutDetails,
} from '../lib/api';
import {
  formatCurrency,
  formatFolio,
  formatShortDate,
  formatTime,
  paymentMethodLabel,
  prepStatusLabel,
  serviceLabel,
  todayIsoDate,
} from '../lib/format';
import type { CashCutReport, OrderFull } from '../types/domain';

interface CashCutModalProps {
  sessionToken: string;
  locationId?: string | null;
  locationName?: string | null;
  onClose: () => void;
}

type CutFilter =
  | { kind: 'all' }
  | { kind: 'efectivo' }
  | { kind: 'transferencia' }
  | { kind: 'pendientes' }
  | { kind: 'canceladas' }
  | { kind: 'user'; staffId: string; name: string };

export function CashCutModal({
  sessionToken,
  locationId,
  locationName,
  onClose,
}: CashCutModalProps) {
  const [date, setDate] = useState(todayIsoDate());
  const [report, setReport] = useState<CashCutReport | null>(null);
  const [details, setDetails] = useState<CashCutDetails | null>(null);
  const [filter, setFilter] = useState<CutFilter | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<OrderFull | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load(targetDate: string) {
    setLoading(true);
    setError(null);
    setSelectedOrder(null);
    try {
      const [rep, det] = await Promise.all([
        fetchDailyCashCutRpc(sessionToken, targetDate, locationId),
        fetchCashCutDetails(targetDate, locationId),
      ]);
      setReport(rep);
      setDetails(det);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar el corte.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setFilter(null);
    void load(date);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, locationId]);

  const userNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of report?.by_user || []) {
      map.set(u.staff_id, u.name);
    }
    return map;
  }, [report]);

  const filteredOrders = useMemo((): OrderFull[] => {
    if (!details || !filter) return [];
    switch (filter.kind) {
      case 'all':
        return details.paidOrders;
      case 'efectivo':
        return details.paidOrders.filter((o) => o.payment?.method === 'efectivo');
      case 'transferencia':
        return details.paidOrders.filter((o) => o.payment?.method === 'transferencia');
      case 'pendientes':
        return details.pendingOrders;
      case 'canceladas':
        return details.cancelledOrders;
      case 'user':
        return details.paidOrders.filter((o) => o.payment?.recorded_by === filter.staffId);
    }
  }, [details, filter]);

  const filterTitle = useMemo(() => {
    if (!filter) return '';
    switch (filter.kind) {
      case 'all':
        return 'Todas las ventas pagadas';
      case 'efectivo':
        return 'Ventas en efectivo';
      case 'transferencia':
        return 'Ventas por transferencia';
      case 'pendientes':
        return 'Cuentas pendientes';
      case 'canceladas':
        return 'Comandas canceladas';
      case 'user':
        return `Cobros de ${filter.name}`;
    }
  }, [filter]);

  function toggleCardFilter(next: CutFilter) {
    setSelectedOrder(null);
    setFilter((prev) => (prev && prev.kind === next.kind && next.kind !== 'user' ? null : next));
  }

  function handleOpenUser(staffId: string, name: string) {
    if (!details) return;
    const userOrders = details.paidOrders.filter((o) => o.payment?.recorded_by === staffId);
    setFilter({ kind: 'user', staffId, name });
    if (userOrders.length === 1) {
      // Si solo tiene 1 cobro, abre directamente la comanda para ver qué pidió
      setSelectedOrder(userOrders[0]);
    } else {
      setSelectedOrder(null);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden">
        <div className="shrink-0 bg-shalom-obsidian text-white px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            {selectedOrder && (
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center"
                title="Volver"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            )}
            <div>
              <h2 className="text-xl font-bold">
                {selectedOrder
                  ? `Comanda ${formatFolio(selectedOrder.folio)}`
                  : `Corte de caja${locationName ? ` · ${locationName}` : ''}`}
              </h2>
              <p className="text-xs text-shalom-cyan">
                {selectedOrder
                  ? `${selectedOrder.customer_name} · ${serviceLabel(selectedOrder.service_type, selectedOrder.table_number)}`
                  : 'Toca cualquier cuadro o usuario para ver el detalle'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {selectedOrder ? (
            /* Detalle completo de la comanda */
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm text-slate-600 space-y-0.5">
                  <p className="font-bold text-shalom-obsidian text-base">
                    {formatFolio(selectedOrder.folio)} · {selectedOrder.customer_name}
                  </p>
                  <p>
                    {serviceLabel(selectedOrder.service_type, selectedOrder.table_number)} ·{' '}
                    {formatShortDate(selectedOrder.created_at)} ·{' '}
                    {formatTime(selectedOrder.created_at)}
                  </p>
                  {selectedOrder.payment && (
                    <p className="text-xs text-slate-500">
                      Cobrado por:{' '}
                      <strong className="text-slate-700">
                        {userNameById.get(selectedOrder.payment.recorded_by) || 'Usuario'}
                      </strong>{' '}
                      · {formatTime(selectedOrder.payment.recorded_at)}
                    </p>
                  )}
                </div>
                <span
                  className={`px-3 py-1 rounded-full text-xs font-extrabold ${
                    selectedOrder.prep_status === 'cancelado'
                      ? 'bg-red-100 text-red-800'
                      : selectedOrder.payment_status === 'pagado'
                        ? 'bg-shalom-lime-soft text-emerald-900'
                        : 'bg-amber-100 text-amber-900'
                  }`}
                >
                  {selectedOrder.prep_status === 'cancelado'
                    ? 'Cancelado'
                    : selectedOrder.payment_status === 'pagado'
                      ? `Pagado · ${paymentMethodLabel(selectedOrder.payment?.method)}`
                      : prepStatusLabel(selectedOrder.prep_status)}
                </span>
              </div>

              {selectedOrder.cancel_reason && (
                <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-2.5 text-sm text-red-800 font-medium">
                  <strong>Motivo de cancelación:</strong> {selectedOrder.cancel_reason}
                </div>
              )}

              <div className="rounded-2xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
                {selectedOrder.items.length === 0 ? (
                  <p className="p-4 text-sm text-slate-500 text-center">
                    No se encontraron platillos en esta comanda.
                  </p>
                ) : (
                  selectedOrder.items.map((item) => (
                    <div key={item.id} className="p-4 flex items-start justify-between gap-3 bg-white">
                      <div>
                        <p className="font-bold text-shalom-obsidian">
                          {item.quantity} × {item.item_name_snapshot}
                          {item.size_name_snapshot && item.size_name_snapshot !== 'Único'
                            ? ` (${item.size_name_snapshot})`
                            : ''}
                          {item.unit_price_snapshot > 0 && (
                            <span className="font-normal text-slate-500 text-sm">
                              {' '}
                              · {formatCurrency(item.unit_price_snapshot)} c/u
                            </span>
                          )}
                        </p>
                        {(item.modifiers_snapshot.length > 0 ||
                          item.presentations_snapshot.length > 0) && (
                          <p className="text-xs text-slate-500 mt-0.5">
                            {[
                              ...item.modifiers_snapshot.map((m) => m.name),
                              ...item.presentations_snapshot.map((p) => p.label),
                            ].join(' · ')}
                          </p>
                        )}
                        {item.notes && (
                          <p className="text-xs text-shalom-orange font-semibold mt-0.5">
                            Nota: {item.notes}
                          </p>
                        )}
                      </div>
                      <span className="font-extrabold text-shalom-obsidian shrink-0">
                        {formatCurrency(item.line_total)}
                      </span>
                    </div>
                  ))
                )}
              </div>

              {selectedOrder.notes && (
                <p className="text-sm bg-orange-50 border border-orange-200 text-orange-950 rounded-xl px-4 py-2.5">
                  <strong>Nota general:</strong> {selectedOrder.notes}
                </p>
              )}

              <div className="rounded-2xl bg-shalom-surface border border-slate-200 p-4 space-y-1.5">
                <div className="flex items-center justify-between text-lg">
                  <span className="font-medium text-slate-700">Total</span>
                  <span className="text-2xl font-black text-shalom-obsidian">
                    {formatCurrency(selectedOrder.total_amount)}
                  </span>
                </div>
                {selectedOrder.payment?.method === 'efectivo' &&
                  selectedOrder.payment.cash_received !== null && (
                    <div className="flex items-center justify-between text-xs text-slate-600 pt-1 border-t border-slate-200">
                      <span>Recibido: {formatCurrency(selectedOrder.payment.cash_received)}</span>
                      <span>Cambio: {formatCurrency(selectedOrder.payment.change_given || 0)}</span>
                    </div>
                  )}
              </div>

              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                className="w-full h-11 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-bold flex items-center justify-center gap-2"
              >
                <ArrowLeft className="w-4 h-4" />
                Volver al corte
              </button>
            </div>
          ) : (
            /* Vista principal del corte + lista filtrada */
            <>
              <div className="flex items-center gap-3">
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="flex-1 h-11 rounded-xl border border-slate-300 px-3 text-sm font-medium"
                />
                <button
                  type="button"
                  onClick={() => void load(date)}
                  className="h-11 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-sm flex items-center gap-2"
                >
                  <RefreshCw className="w-4 h-4" />
                  Actualizar
                </button>
              </div>

              {error && (
                <div className="rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm p-3 font-medium">
                  {error}
                </div>
              )}

              {loading ? (
                <div className="py-10 text-center text-slate-500">Calculando corte...</div>
              ) : report ? (
                <>
                  {/* 3 tarjetas principales clickeables */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <button
                      type="button"
                      onClick={() => toggleCardFilter({ kind: 'all' })}
                      className={`text-left rounded-2xl bg-shalom-obsidian text-white p-4 transition hover:brightness-110 active:scale-[0.98] ${
                        filter?.kind === 'all' ? 'ring-4 ring-shalom-cyan' : ''
                      }`}
                    >
                      <p className="text-xs text-shalom-cyan font-medium">Ventas totales</p>
                      <p className="text-2xl font-bold mt-1">{formatCurrency(report.sales_total)}</p>
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleCardFilter({ kind: 'efectivo' })}
                      className={`text-left rounded-2xl bg-shalom-lime-soft border border-shalom-lime/40 p-4 transition hover:brightness-95 active:scale-[0.98] ${
                        filter?.kind === 'efectivo' ? 'ring-4 ring-shalom-lime' : ''
                      }`}
                    >
                      <p className="text-xs text-emerald-800 font-medium">Efectivo</p>
                      <p className="text-2xl font-bold text-emerald-950 mt-1">
                        {formatCurrency(report.efectivo_total)}
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleCardFilter({ kind: 'transferencia' })}
                      className={`text-left rounded-2xl bg-sky-50 border border-shalom-cyan/40 p-4 transition hover:brightness-95 active:scale-[0.98] ${
                        filter?.kind === 'transferencia' ? 'ring-4 ring-shalom-cyan' : ''
                      }`}
                    >
                      <p className="text-xs text-shalom-cyan-dark font-medium">Transferencias</p>
                      <p className="text-2xl font-bold text-shalom-obsidian mt-1">
                        {formatCurrency(report.transferencias_total)}
                      </p>
                    </button>
                  </div>

                  {/* 2 tarjetas secundarias clickeables */}
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => toggleCardFilter({ kind: 'pendientes' })}
                      className={`text-left rounded-2xl bg-amber-50 border border-amber-200 p-4 transition hover:brightness-95 active:scale-[0.98] ${
                        filter?.kind === 'pendientes' ? 'ring-4 ring-amber-400' : ''
                      }`}
                    >
                      <p className="text-xs text-amber-800 font-medium">Cuentas pendientes</p>
                      <p className="text-lg font-bold text-amber-950 mt-1">
                        {report.pending_count} · {formatCurrency(report.pending_total)}
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleCardFilter({ kind: 'canceladas' })}
                      className={`text-left rounded-2xl bg-red-50 border border-red-200 p-4 transition hover:brightness-95 active:scale-[0.98] ${
                        filter?.kind === 'canceladas' ? 'ring-4 ring-red-400' : ''
                      }`}
                    >
                      <p className="text-xs text-red-700 font-medium">Cancelaciones</p>
                      <p className="text-lg font-bold text-red-900 mt-1">{report.cancelled_count}</p>
                    </button>
                  </div>

                  {/* Detalle filtrado cuando se selecciona un cuadro o usuario */}
                  {filter && (
                    <div className="space-y-2 pt-1">
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-extrabold text-shalom-obsidian">
                          {filterTitle} ({filteredOrders.length})
                        </h3>
                        <button
                          type="button"
                          onClick={() => setFilter(null)}
                          className="text-xs font-semibold text-slate-500 hover:text-shalom-obsidian"
                        >
                          Ocultar
                        </button>
                      </div>

                      {filteredOrders.length === 0 ? (
                        <p className="text-sm text-slate-500 bg-slate-50 border border-slate-200 rounded-xl p-4 text-center">
                          Sin comandas en esta categoría.
                        </p>
                      ) : (
                        <div className="divide-y divide-slate-200 border border-slate-200 rounded-2xl overflow-hidden">
                          {filteredOrders.map((order) => (
                            <button
                              key={order.id}
                              type="button"
                              onClick={() => setSelectedOrder(order)}
                              className="w-full text-left px-4 py-3 flex items-center justify-between gap-3 bg-white hover:bg-sky-50/60 transition"
                            >
                              <div className="min-w-0">
                                <p className="font-bold text-shalom-obsidian text-sm">
                                  {formatFolio(order.folio)} · {order.customer_name}
                                  <span className="font-normal text-slate-500">
                                    {' '}
                                    · {serviceLabel(order.service_type, order.table_number)}
                                  </span>
                                </p>
                                <p className="text-xs text-slate-500 mt-0.5 truncate">
                                  {order.prep_status === 'cancelado'
                                    ? `Cancelado${order.cancel_reason ? ` · ${order.cancel_reason}` : ''}`
                                    : order.payment
                                      ? `${paymentMethodLabel(order.payment.method)} · ${formatTime(order.payment.recorded_at)} · ${
                                          userNameById.get(order.payment.recorded_by) || 'Usuario'
                                        }`
                                      : `${prepStatusLabel(order.prep_status)} · ${formatTime(order.created_at)}`}
                                </p>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span className="font-extrabold text-shalom-obsidian">
                                  {formatCurrency(order.total_amount)}
                                </span>
                                <ChevronRight className="w-4 h-4 text-slate-400" />
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Cobros por usuario (clickeables para abrir comanda) */}
                  <div className="space-y-2">
                    <h3 className="text-sm font-bold text-slate-900">Cobros por usuario</h3>
                    {report.by_user.length === 0 ? (
                      <p className="text-sm text-slate-500 bg-slate-50 rounded-xl p-4 text-center">
                        Sin pagos registrados en esta fecha.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-200 border border-slate-200 rounded-2xl overflow-hidden">
                        {report.by_user.map((u) => (
                          <button
                            key={u.staff_id}
                            type="button"
                            onClick={() => handleOpenUser(u.staff_id, u.name)}
                            className={`w-full text-left px-4 py-3 flex items-center justify-between transition ${
                              filter?.kind === 'user' && filter.staffId === u.staff_id
                                ? 'bg-sky-50'
                                : 'bg-white hover:bg-slate-50'
                            }`}
                          >
                            <div>
                              <p className="font-semibold text-slate-900">{u.name}</p>
                              <p className="text-xs text-slate-500">
                                {u.payments_count} cobro(s) · Efec. {formatCurrency(u.efectivo)} ·
                                Transf. {formatCurrency(u.transferencias)}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <p className="font-bold text-shalom-obsidian">
                                {formatCurrency(u.total)}
                              </p>
                              <ChevronRight className="w-4 h-4 text-slate-400" />
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              ) : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
