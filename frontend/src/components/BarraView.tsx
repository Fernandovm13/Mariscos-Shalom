import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  LogOut,
  MoreHorizontal,
  Plus,
  Printer,
  Receipt,
  Settings,
  X,
} from 'lucide-react';
import {
  payAccountRpc,
  recordPaymentRpc,
  setStaffShiftRpc,
  updateOrderStatusRpc,
} from '../lib/api';
import { useBackHandler } from '../lib/backGuard';
import {
  formatCurrency,
  formatFolio,
  formatShortDate,
  formatTime,
  paymentMethodLabel,
  prepStatusLabel,
  serviceLabel,
} from '../lib/format';
import { playAlert } from '../lib/sound';
import { BranchShiftSelector } from './BranchShiftSelector';
import { CashCutModal } from './CashCutModal';
import { IngredientsModal } from './IngredientsModal';
import { InventoryModal } from './InventoryModal';
import { MenuAdminModal } from './MenuAdminModal';
import { NewOrderPanel } from './NewOrderPanel';
import { OrderChangeModal } from './OrderChangeModal';
import { TicketPrintModal } from './TicketPrintModal';
import type {
  CatalogBundle,
  LocationInfo,
  OpenAccount,
  OrderFull,
  PaymentMethod,
  StaffSession,
} from '../types/domain';

interface BarraViewProps {
  session: StaffSession;
  locations: LocationInfo[];
  activeLocation: LocationInfo | null;
  catalog: CatalogBundle | null;
  orders: OrderFull[];
  openAccounts: OpenAccount[];
  onShiftChanged: (onShift: boolean, locationId?: string) => void;
  onRefresh: () => Promise<void>;
  onLogout: () => void;
}

export function BarraView({
  session,
  locations,
  activeLocation,
  catalog,
  orders,
  openAccounts,
  onShiftChanged,
  onRefresh,
  onLogout,
}: BarraViewProps) {
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const [filter, setFilter] = useState<'activas' | 'ventas' | 'listas' | 'cobrar'>('activas');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);

  const [showNewOrder, setShowNewOrder] = useState(false);
  const [showCashCut, setShowCashCut] = useState(false);
  const [showInventory, setShowInventory] = useState(false);
  const [showMenuAdmin, setShowMenuAdmin] = useState(false);
  const [showIngredients, setShowIngredients] = useState(false);
  const [showPayModal, setShowPayModal] = useState(false);
  const [printOrder, setPrintOrder] = useState<OrderFull | null>(null);
  const [changeModal, setChangeModal] = useState<{ order: OrderFull; mode: 'edit' | 'cancel' } | null>(null);

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('efectivo');
  const [cashInput, setCashInput] = useState('');
  const [transferVerified, setTransferVerified] = useState(false);
  const [payWholeAccount, setPayWholeAccount] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const detailRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!feedback || feedback.type !== 'ok') return;
    const timer = window.setTimeout(() => setFeedback(null), 6000);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  useBackHandler(() => {
    if (changeModal) {
      setChangeModal(null);
      return true;
    }
    if (showPayModal) {
      setShowPayModal(false);
      return true;
    }
    if (printOrder) {
      setPrintOrder(null);
      return true;
    }
    if (showIngredients) {
      setShowIngredients(false);
      return true;
    }
    if (showMenuAdmin) {
      setShowMenuAdmin(false);
      return true;
    }
    if (showInventory) {
      setShowInventory(false);
      return true;
    }
    if (showCashCut) {
      setShowCashCut(false);
      return true;
    }
    if (moreMenuOpen) {
      setMoreMenuOpen(false);
      return true;
    }
    if (filter !== 'activas') {
      setFilter('activas');
      return true;
    }
    if (scope !== 'mine') {
      setScope('mine');
      return true;
    }
    return false;
  }, true);

  const allActiveOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          o.prep_status !== 'cancelado' &&
          !(o.prep_status === 'entregado' && o.payment_status === 'pagado'),
      ),
    [orders],
  );

  const allSalesOrders = useMemo(
    () => orders.filter((o) => o.prep_status !== 'cancelado'),
    [orders],
  );

  const myActiveOrders = useMemo(
    () => allActiveOrders.filter((o) => o.created_by === session.user.id),
    [allActiveOrders, session.user.id],
  );

  const mySalesOrders = useMemo(
    () => allSalesOrders.filter((o) => o.created_by === session.user.id),
    [allSalesOrders, session.user.id],
  );

  const activeOrders = scope === 'mine' ? myActiveOrders : allActiveOrders;
  const salesOrders = scope === 'mine' ? mySalesOrders : allSalesOrders;

  const filteredOrders = useMemo(() => {
    if (filter === 'ventas') return salesOrders;
    if (filter === 'listas') return activeOrders.filter((o) => o.prep_status === 'listo');
    if (filter === 'cobrar') return activeOrders.filter((o) => o.payment_status === 'pendiente');
    return activeOrders;
  }, [activeOrders, salesOrders, filter]);

  const selectedOrder =
    filteredOrders.find((o) => o.id === selectedOrderId) ||
    filteredOrders[0] ||
    (filter === 'ventas' ? salesOrders[0] : activeOrders[0]) ||
    null;

  const accountPendingOrders = useMemo(() => {
    if (!selectedOrder) return [];
    return orders.filter(
      (o) =>
        o.account_id === selectedOrder.account_id &&
        o.prep_status !== 'cancelado' &&
        o.payment_status === 'pendiente',
    );
  }, [orders, selectedOrder]);

  const accountPendingTotal = useMemo(
    () => accountPendingOrders.reduce((s, o) => s + o.total_amount, 0),
    [accountPendingOrders],
  );

  const outOfStock = catalog?.ingredients.filter((i) => !i.is_available) || [];
  const outOfStockAguas = useMemo(() => {
    const agua = catalog?.items.find((i) => {
      const n = i.name.toLowerCase();
      return n.includes('agua fresca') || n.includes('aguas frescas') || (n.includes('agua') && !n.includes('aguachile'));
    });
    const grp =
      agua?.presentation_groups.find((g) => g.name.toLowerCase().includes('sabor')) ||
      agua?.presentation_groups[0];
    return grp?.options.filter((o) => !o.is_active).map((o) => `Agua de ${o.label}`) || [];
  }, [catalog]);
  const outCount = outOfStock.length + outOfStockAguas.length;

  const targetAmount =
    payWholeAccount && accountPendingOrders.length > 1
      ? accountPendingTotal
      : selectedOrder?.total_amount || 0;
  const parsedCash = Number(cashInput || 0);
  const changePreview =
    paymentMethod === 'efectivo' && parsedCash >= targetAmount
      ? parsedCash - targetAmount
      : null;

  function statusBadge(status: string) {
    if (status === 'listo') {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-shalom-lime text-shalom-dark shrink-0">
          Listo ✓
        </span>
      );
    }
    if (status === 'en_preparacion') {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-shalom-amber text-shalom-obsidian shrink-0">
          Preparando
        </span>
      );
    }
    if (status === 'en_cola') {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-sky-100 text-shalom-cyan-dark shrink-0">
          En cola
        </span>
      );
    }
    return (
      <span className="px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-slate-200 text-slate-700 shrink-0">
        {prepStatusLabel(status)}
      </span>
    );
  }

  function cardStyle(order: OrderFull, isSelected: boolean): string {
    let bg = 'bg-white border-slate-200';
    if (order.prep_status === 'listo') bg = 'bg-shalom-lime-soft border-shalom-lime/60';
    else if (order.prep_status === 'en_preparacion') bg = 'bg-shalom-amber-soft border-amber-300';
    return `${bg} ${isSelected ? 'ring-2 ring-shalom-cyan shadow-sm' : 'hover:shadow-sm'}`;
  }

  function openPayment() {
    setPaymentMethod('efectivo');
    setCashInput('');
    setTransferVerified(false);
    setPayWholeAccount(false);
    setFeedback(null);
    setShowPayModal(true);
  }

  async function handleConfirmPayment() {
    if (!selectedOrder) return;
    setBusy(true);
    setFeedback(null);
    try {
      if (payWholeAccount && accountPendingOrders.length > 1) {
        const res = await payAccountRpc({
          sessionToken: session.session_token,
          accountId: selectedOrder.account_id,
          method: paymentMethod,
          cashReceived: paymentMethod === 'efectivo' ? parsedCash : undefined,
          transferVerified: paymentMethod === 'transferencia' ? transferVerified : false,
        });
        playAlert('ready');
        setFeedback({
          type: 'ok',
          text:
            paymentMethod === 'efectivo'
              ? `Cuenta completa cobrada (${res.orders_paid} órdenes). Cambio: ${formatCurrency(res.change_given)}.`
              : `Cuenta completa cobrada por transferencia (${res.orders_paid} órdenes).`,
        });
      } else {
        const res = await recordPaymentRpc({
          sessionToken: session.session_token,
          orderId: selectedOrder.id,
          method: paymentMethod,
          cashReceived: paymentMethod === 'efectivo' ? parsedCash : undefined,
          transferVerified: paymentMethod === 'transferencia' ? transferVerified : false,
        });
        playAlert('ready');
        setFeedback({
          type: 'ok',
          text:
            paymentMethod === 'efectivo'
              ? `${formatFolio(res.folio)} pagado. Cambio: ${formatCurrency(res.change_given)}.`
              : `${formatFolio(res.folio)} pagado por transferencia.`,
        });
      }
      setShowPayModal(false);
      setCashInput('');
      setTransferVerified(false);
      setPayWholeAccount(false);
      await onRefresh();
    } catch (e) {
      setFeedback({ type: 'err', text: e instanceof Error ? e.message : 'Error al cobrar.' });
      playAlert('warning');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeliver(orderId: string) {
    setBusy(true);
    setFeedback(null);
    try {
      await updateOrderStatusRpc(session.session_token, orderId, 'entregado');
      await onRefresh();
    } catch (e) {
      setFeedback({ type: 'err', text: e instanceof Error ? e.message : 'Error al entregar.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleStartShift(locationId: string) {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await setStaffShiftRpc(session.session_token, true, locationId);
      onShiftChanged(res.on_shift, res.location_id || locationId);
      await onRefresh();
    } catch (e) {
      setFeedback({ type: 'err', text: e instanceof Error ? e.message : 'Error al iniciar turno.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleEndShift() {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await setStaffShiftRpc(session.session_token, false, activeLocation?.id);
      onShiftChanged(res.on_shift, res.location_id || activeLocation?.id);
      await onRefresh();
    } catch (e) {
      setFeedback({ type: 'err', text: e instanceof Error ? e.message : 'Error al terminar turno.' });
    } finally {
      setBusy(false);
    }
  }

  if (!session.user.on_shift) {
    return (
      <BranchShiftSelector
        title="Barra y caja"
        session={session}
        locations={locations}
        activeLocation={activeLocation}
        busy={busy}
        error={feedback?.type === 'err' ? feedback.text : null}
        onConfirm={(locId) => void handleStartShift(locId)}
        onLogout={onLogout}
      />
    );
  }

  return (
    <div className="flex-1 flex flex-col bg-shalom-surface min-h-0">
      {/* Encabezado único y ordenado con todas las acciones */}
      <header className="sticky top-0 z-20 shrink-0 bg-shalom-obsidian text-white px-3 sm:px-4 py-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src="/logo-shalom.jpg"
            alt="Shalom"
            className="w-9 h-9 rounded-lg object-cover ring-1 ring-shalom-cyan/50 shrink-0"
          />
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-extrabold leading-tight truncate">
              Barra y caja
            </h1>
            <p className="text-[11px] text-shalom-cyan font-medium truncate">
              Bienvenido, <strong className="text-white">{session.user.name}</strong>
              {activeLocation ? ` · ${activeLocation.name}` : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowInventory(true)}
            className="h-9 px-2.5 sm:px-3 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold flex items-center gap-1"
            title="Inventario del día"
          >
            <ClipboardList className="w-3.5 h-3.5 text-shalom-cyan" />
            <span>Inventario</span>
          </button>
          <button
            type="button"
            onClick={() => setShowCashCut(true)}
            className="h-9 px-2.5 sm:px-3 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold flex items-center gap-1"
            title="Corte de caja"
          >
            <Receipt className="w-3.5 h-3.5 text-shalom-cyan" />
            <span>Corte</span>
          </button>
          <button
            type="button"
            onClick={() => setShowMenuAdmin(true)}
            className="h-9 px-2.5 sm:px-3 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold flex items-center gap-1"
            title="Administrar menú"
          >
            <Settings className="w-3.5 h-3.5 text-shalom-cyan" />
            <span>Menú</span>
          </button>
          <button
            type="button"
            onClick={() => setShowIngredients(true)}
            className={`h-9 px-2.5 sm:px-3 rounded-xl text-xs font-bold transition ${
              outCount > 0
                ? 'bg-red-500/30 border border-red-400/60 text-red-100 hover:bg-red-500/40'
                : 'bg-white/10 hover:bg-white/20 text-white'
            }`}
            title="Ingredientes agotados"
          >
            Agotados{outCount > 0 ? ` (${outCount})` : ''}
          </button>
          <button
            type="button"
            onClick={() => setShowNewOrder(true)}
            className="h-9 px-3 sm:px-3.5 rounded-xl bg-shalom-cyan hover:bg-shalom-cyan-dark text-shalom-dark text-xs font-black flex items-center gap-1 shadow-sm"
          >
            <Plus className="w-4 h-4" />
            <span>Nuevo pedido</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleEndShift()}
            className="h-9 px-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold"
            title="Terminar turno y cambiar sucursal"
          >
            Terminar turno
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="h-9 px-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold flex items-center gap-1"
            title="Salir"
          >
            <LogOut className="w-4 h-4" />
            <span className="hidden sm:inline">Salir</span>
          </button>
        </div>
      </header>

      {/* Split-view limpio */}
      <div className="flex-1 grid grid-cols-1 md:grid-cols-12 min-h-0">
        {/* Columna izquierda: filtros + tarjetas compactas */}
        <aside className="md:col-span-5 lg:col-span-4 border-b md:border-b-0 md:border-r border-slate-200 p-3 sm:p-4 space-y-2.5 bg-white/60 min-w-0">
          <div className="grid grid-cols-2 gap-1 bg-slate-200/70 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setScope('mine')}
              className={`h-8 rounded-lg text-xs font-extrabold transition ${
                scope === 'mine'
                  ? 'bg-white text-shalom-obsidian shadow-sm'
                  : 'text-slate-600 hover:text-shalom-obsidian'
              }`}
            >
              Mis pedidos ({myActiveOrders.length})
            </button>
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`h-8 rounded-lg text-xs font-extrabold transition ${
                scope === 'all'
                  ? 'bg-white text-shalom-obsidian shadow-sm'
                  : 'text-slate-600 hover:text-shalom-obsidian'
              }`}
            >
              Todos ({allActiveOrders.length})
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {(
              [
                ['activas', `Activas (${activeOrders.length})`],
                ['ventas', `Ventas (${salesOrders.length})`],
                ['listas', 'Listas'],
                ['cobrar', 'Por cobrar'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setFilter(k)}
                className={`h-9 rounded-xl text-[11px] font-bold border transition px-1 truncate ${
                  filter === k
                    ? 'bg-shalom-obsidian text-white border-shalom-obsidian'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="space-y-2 max-h-[50dvh] md:max-h-[calc(100dvh-11rem)] overflow-y-auto pr-0.5">
            {filteredOrders.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-6 text-center text-xs text-slate-500">
                No hay comandas en este filtro.
              </div>
            ) : (
              filteredOrders.map((order) => (
                <button
                  key={order.id}
                  type="button"
                  onClick={() => {
                    setSelectedOrderId(order.id);
                    setMoreMenuOpen(false);
                    setFeedback(null);
                    if (window.innerWidth < 768) {
                      setTimeout(() => {
                        detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }, 50);
                    }
                  }}
                  className={`w-full text-left rounded-2xl border p-3.5 transition ${cardStyle(
                    order,
                    selectedOrder?.id === order.id,
                  )}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-extrabold text-shalom-obsidian text-sm sm:text-base truncate">
                      {formatFolio(order.folio)} · {order.customer_name}
                    </span>
                    {statusBadge(order.prep_status)}
                  </div>
                  <div className="flex items-center justify-between mt-1.5 text-xs">
                    <span className="text-slate-600 font-medium truncate">
                      {serviceLabel(order.service_type, order.table_number)} ·{' '}
                      {order.payment_status === 'pagado' ? 'Pagado' : 'Pendiente'}
                      {(order.has_out_of_stock_alert || order.change_pending) && ' · ⚠'}
                    </span>
                    <span className="font-black text-shalom-obsidian shrink-0">
                      {formatCurrency(order.total_amount)}
                    </span>
                  </div>
                </button>
              ))
            )}
          </div>
        </aside>

        {/* Columna derecha: aviso global + ticket limpio con menú ⋯ y botón Cobrar */}
        <section
          ref={detailRef}
          className="md:col-span-7 lg:col-span-8 p-4 sm:p-6 min-w-0 scroll-mt-20 safe-pb-lg space-y-3"
        >
          {feedback && (
            <div
              className={`max-w-3xl rounded-2xl px-4 py-3 text-sm font-bold flex items-center justify-between gap-2 shadow-sm ${
                feedback.type === 'ok'
                  ? 'bg-shalom-lime-soft border border-shalom-lime text-emerald-950'
                  : 'bg-red-50 border border-red-300 text-red-800'
              }`}
            >
              <span>{feedback.text}</span>
              <button
                type="button"
                onClick={() => setFeedback(null)}
                className="p-1 rounded-lg hover:bg-black/10 shrink-0"
                title="Cerrar aviso"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {selectedOrder ? (
            <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-5 sm:p-6 space-y-5 max-w-3xl">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-2xl sm:text-3xl font-black text-shalom-obsidian break-words">
                    {formatFolio(selectedOrder.folio)} · {selectedOrder.customer_name}
                  </h2>
                  <p className="text-sm text-slate-500 mt-0.5">
                    {serviceLabel(selectedOrder.service_type, selectedOrder.table_number)} ·{' '}
                    {formatShortDate(selectedOrder.created_at)} ·{' '}
                    {formatTime(selectedOrder.created_at)}
                  </p>
                </div>

                <div className="relative flex items-center gap-2 shrink-0">
                  {statusBadge(selectedOrder.prep_status)}
                  {selectedOrder.prep_status !== 'entregado' &&
                    selectedOrder.prep_status !== 'cancelado' && (
                      <>
                        <button
                          type="button"
                          onClick={() => setMoreMenuOpen((v) => !v)}
                          className="w-10 h-10 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 flex items-center justify-center text-shalom-obsidian"
                          title="Más opciones"
                        >
                          <MoreHorizontal className="w-5 h-5" />
                        </button>
                        {moreMenuOpen && (
                          <div className="absolute left-0 sm:left-auto sm:right-0 top-12 w-48 bg-white border border-slate-200 rounded-2xl shadow-xl p-1.5 space-y-1 z-20">
                            {(selectedOrder.prep_status === 'en_cola' ||
                              selectedOrder.prep_status === 'en_preparacion') && (
                              <button
                                type="button"
                                onClick={() => {
                                  setMoreMenuOpen(false);
                                  setChangeModal({ order: selectedOrder, mode: 'edit' });
                                }}
                                className="w-full text-left px-3 py-2.5 rounded-xl text-xs font-bold text-slate-800 hover:bg-slate-100"
                              >
                                Solicitar cambio
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setMoreMenuOpen(false);
                                setChangeModal({ order: selectedOrder, mode: 'cancel' });
                              }}
                              className="w-full text-left px-3 py-2.5 rounded-xl text-xs font-bold text-red-700 hover:bg-red-50"
                            >
                              Cancelar comanda
                            </button>
                          </div>
                        )}
                      </>
                    )}
                </div>
              </div>

              {selectedOrder.has_out_of_stock_alert && (
                <div className="rounded-xl bg-red-50 border border-red-300 px-3.5 py-2.5 text-sm font-bold text-red-800 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  Alerta: esta comanda contiene un ingrediente agotado.
                </div>
              )}

              {selectedOrder.change_summary && (
                <div className="rounded-xl bg-orange-50 border border-orange-300 px-3.5 py-2.5 text-sm font-semibold text-orange-950">
                  <strong>Cambio solicitado:</strong> {selectedOrder.change_summary}{' '}
                  {selectedOrder.change_pending && '(esperando confirmación de cocina)'}
                </div>
              )}

              {/* Ticket limpio */}
              <div className="divide-y divide-slate-100 border-t border-b border-slate-200">
                {selectedOrder.items.map((item) => (
                  <div key={item.id} className="py-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-base sm:text-lg font-bold text-shalom-obsidian break-words">
                        {item.quantity} × {item.item_name_snapshot}{' '}
                        {item.size_name_snapshot !== 'Único'
                          ? item.size_name_snapshot.toLowerCase()
                          : ''}
                        {item.unit_price_snapshot > 0 && (
                          <span className="font-normal text-slate-500 text-sm">
                            {' '}
                            ({formatCurrency(item.unit_price_snapshot)} c/u)
                          </span>
                        )}
                      </p>
                      {(item.modifiers_snapshot.length > 0 ||
                        item.presentations_snapshot.length > 0) && (
                        <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                          {[
                            ...item.modifiers_snapshot.map((m) => m.name),
                            ...item.presentations_snapshot.map((p) => p.label),
                          ].join(' · ')}
                        </p>
                      )}
                      {item.notes && (
                        <p className="text-xs font-semibold text-shalom-orange mt-0.5">
                          Nota: {item.notes}
                        </p>
                      )}
                    </div>
                    <span className="text-base sm:text-lg font-extrabold text-shalom-obsidian shrink-0">
                      {formatCurrency(item.line_total)}
                    </span>
                  </div>
                ))}
              </div>

              {selectedOrder.notes && (
                <p className="text-sm bg-orange-50 border border-orange-200 text-orange-950 rounded-xl px-4 py-2.5">
                  <strong>Nota general:</strong> {selectedOrder.notes}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xl font-medium text-slate-600">Total</span>
                <span className="text-3xl font-black text-shalom-obsidian">
                  {formatCurrency(selectedOrder.total_amount)}
                </span>
              </div>

              {/* Acciones principales */}
              <div className="flex flex-wrap gap-2.5">
                {selectedOrder.payment_status === 'pendiente' &&
                selectedOrder.prep_status !== 'cancelado' ? (
                  <button
                    type="button"
                    onClick={openPayment}
                    className="flex-1 min-w-[180px] h-14 rounded-2xl bg-shalom-obsidian hover:bg-shalom-deep text-white text-base sm:text-lg font-extrabold active:scale-[0.98] transition"
                  >
                    Cobrar {formatCurrency(selectedOrder.total_amount)}
                  </button>
                ) : selectedOrder.payment_status === 'pagado' ? (
                  <div className="flex-1 min-w-[180px] rounded-2xl bg-shalom-lime-soft border border-shalom-lime px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-emerald-950 text-sm">
                      Pagado · {paymentMethodLabel(selectedOrder.payment?.method)}
                    </span>
                    {selectedOrder.payment?.method === 'efectivo' &&
                      selectedOrder.payment.change_given !== null && (
                        <span className="text-xs font-semibold text-emerald-900">
                          Cambio: {formatCurrency(selectedOrder.payment.change_given)}
                        </span>
                      )}
                  </div>
                ) : null}

                <button
                  type="button"
                  onClick={() => setPrintOrder(selectedOrder)}
                  className="h-14 px-4 rounded-2xl bg-sky-50 hover:bg-sky-100 border border-shalom-cyan text-shalom-obsidian text-sm sm:text-base font-extrabold flex items-center justify-center gap-1.5"
                >
                  <Printer className="w-5 h-5 text-shalom-cyan-dark" />
                  <span>Imprimir ticket</span>
                </button>

                {selectedOrder.prep_status === 'listo' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDeliver(selectedOrder.id)}
                    className="h-14 px-5 rounded-2xl bg-shalom-lime hover:brightness-95 text-shalom-dark text-base font-extrabold flex items-center justify-center gap-1.5"
                  >
                    <CheckCircle2 className="w-5 h-5" />
                    Marcar entregado
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="bg-white rounded-3xl border border-slate-200 p-12 text-center text-slate-500">
              Selecciona una comanda o presiona <strong>+ Nuevo pedido</strong> para comenzar.
            </div>
          )}
        </section>
      </div>

      {/* Modal enfocado de Cobro */}
      {showPayModal && selectedOrder && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[90dvh] flex flex-col">
            <div className="shrink-0 bg-shalom-obsidian text-white px-5 py-4 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-extrabold">
                  Cobrar {formatFolio(selectedOrder.folio)}
                </h3>
                <p className="text-xs text-shalom-cyan">
                  {selectedOrder.customer_name} ·{' '}
                  {serviceLabel(selectedOrder.service_type, selectedOrder.table_number)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPayModal(false)}
                className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto safe-pb">
              {accountPendingOrders.length > 1 && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setPayWholeAccount(false)}
                    className={`h-10 rounded-xl text-xs font-bold border ${
                      !payWholeAccount
                        ? 'bg-shalom-cyan text-white border-shalom-cyan-dark'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    Solo esta ({formatCurrency(selectedOrder.total_amount)})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPayWholeAccount(true)}
                    className={`h-10 rounded-xl text-xs font-bold border ${
                      payWholeAccount
                        ? 'bg-shalom-cyan text-white border-shalom-cyan-dark'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    Cuenta completa ({formatCurrency(accountPendingTotal)})
                  </button>
                </div>
              )}

              <div className="rounded-2xl bg-shalom-surface border border-slate-200 py-3.5 text-center">
                <p className="text-xs text-slate-500 font-semibold">
                  {payWholeAccount && accountPendingOrders.length > 1
                    ? `${accountPendingOrders.length} órdenes de la cuenta`
                    : 'Total a cobrar'}
                </p>
                <p className="text-3xl font-black text-shalom-obsidian mt-0.5">
                  {formatCurrency(targetAmount)}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setPaymentMethod('efectivo')}
                  className={`h-11 rounded-xl text-sm font-bold border transition ${
                    paymentMethod === 'efectivo'
                      ? 'bg-shalom-obsidian text-white border-shalom-obsidian'
                      : 'bg-white text-shalom-obsidian border-slate-300'
                  }`}
                >
                  Efectivo
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentMethod('transferencia')}
                  className={`h-11 rounded-xl text-sm font-bold border transition ${
                    paymentMethod === 'transferencia'
                      ? 'bg-shalom-obsidian text-white border-shalom-obsidian'
                      : 'bg-white text-shalom-obsidian border-slate-300'
                  }`}
                >
                  Transferencia
                </button>
              </div>

              {paymentMethod === 'efectivo' ? (
                <div className="space-y-1.5">
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={cashInput}
                    onChange={(e) => setCashInput(e.target.value)}
                    placeholder={`Recibe $ (mín. ${targetAmount})`}
                    className="w-full h-12 rounded-xl border border-slate-300 px-3 text-base font-bold text-shalom-obsidian"
                  />
                  {changePreview !== null && (
                    <p className="text-center text-sm font-bold text-emerald-700">
                      Cambio:{' '}
                      <strong className="text-lg font-black">
                        {formatCurrency(changePreview)}
                      </strong>
                    </p>
                  )}
                </div>
              ) : (
                <label className="flex items-center gap-2.5 text-sm font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={transferVerified}
                    onChange={(e) => setTransferVerified(e.target.checked)}
                    className="w-5 h-5 rounded accent-shalom-cyan"
                  />
                  Confirmo que verifiqué la transferencia en la cuenta
                </label>
              )}

              <button
                type="button"
                disabled={
                  busy ||
                  (paymentMethod === 'efectivo' && parsedCash < targetAmount) ||
                  (paymentMethod === 'transferencia' && !transferVerified)
                }
                onClick={() => void handleConfirmPayment()}
                className="w-full h-14 rounded-2xl bg-shalom-obsidian hover:bg-shalom-deep disabled:bg-slate-300 text-white text-lg font-extrabold active:scale-[0.98] transition"
              >
                {busy
                  ? 'Registrando...'
                  : payWholeAccount && accountPendingOrders.length > 1
                    ? 'Cobrar cuenta completa'
                    : 'Confirmar pago'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Nuevo pedido (flujo 3 pasos intacto) */}
      {showNewOrder && catalog && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-0 sm:p-4">
          <div className="bg-shalom-surface w-full h-[100dvh] sm:h-[92dvh] sm:max-w-4xl lg:max-w-5xl sm:rounded-3xl overflow-hidden flex flex-col shadow-2xl">
            <div className="shrink-0 bg-shalom-obsidian text-white px-5 py-3.5 flex items-center justify-between">
              <h2 className="text-lg font-extrabold">Nuevo pedido</h2>
              <span className="text-xs text-shalom-cyan font-semibold">Barra</span>
            </div>
            <div className="flex-1 min-h-0 flex flex-col">
              <NewOrderPanel
                sessionToken={session.session_token}
                catalog={catalog}
                openAccounts={openAccounts}
                locationId={activeLocation?.id}
                defaultServiceType={activeLocation?.is_express ? 'para_llevar' : 'comer_aqui'}
                onOrderCreated={async () => {
                  await onRefresh();
                  setShowNewOrder(false);
                }}
                onCancel={() => setShowNewOrder(false)}
              />
            </div>
          </div>
        </div>
      )}

      {showCashCut && (
        <CashCutModal
          sessionToken={session.session_token}
          locationId={activeLocation?.id}
          locationName={activeLocation?.name}
          onClose={() => setShowCashCut(false)}
        />
      )}

      {showInventory && (
        <InventoryModal
          sessionToken={session.session_token}
          locationId={activeLocation?.id}
          locationName={activeLocation?.name}
          onClose={() => setShowInventory(false)}
        />
      )}

      {showMenuAdmin && catalog && (
        <MenuAdminModal
          sessionToken={session.session_token}
          catalog={catalog}
          onChanged={onRefresh}
          onClose={() => setShowMenuAdmin(false)}
        />
      )}

      {showIngredients && catalog && (
        <IngredientsModal
          sessionToken={session.session_token}
          ingredients={catalog.ingredients}
          locationId={activeLocation?.id}
          locationName={activeLocation?.name}
          onChanged={onRefresh}
          onClose={() => setShowIngredients(false)}
        />
      )}

      {printOrder && (
        <TicketPrintModal
          order={printOrder}
          allOrders={orders}
          locationName={activeLocation?.name || 'Matriz'}
          staffName={session.user.name}
          allowKitchenMode={true}
          initialMode="cliente"
          onClose={() => setPrintOrder(null)}
        />
      )}

      {changeModal && (
        <OrderChangeModal
          sessionToken={session.session_token}
          order={changeModal.order}
          mode={changeModal.mode}
          onChanged={onRefresh}
          onClose={() => setChangeModal(null)}
        />
      )}
    </div>
  );
}
