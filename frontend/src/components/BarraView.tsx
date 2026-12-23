import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  LogOut,
  Plus,
  Settings,
  XCircle,
} from 'lucide-react';
import {
  payAccountRpc,
  recordPaymentRpc,
  updateOrderStatusRpc,
} from '../lib/api';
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
import { CashCutModal } from './CashCutModal';
import { MenuAdminModal } from './MenuAdminModal';
import { NewOrderPanel } from './NewOrderPanel';
import { OrderChangeModal } from './OrderChangeModal';
import type {
  CatalogBundle,
  OpenAccount,
  OrderFull,
  PaymentMethod,
  StaffSession,
} from '../types/domain';

interface BarraViewProps {
  session: StaffSession;
  catalog: CatalogBundle | null;
  orders: OrderFull[];
  openAccounts: OpenAccount[];
  onRefresh: () => Promise<void>;
  onLogout: () => void;
}

export function BarraView({
  session,
  catalog,
  orders,
  openAccounts,
  onRefresh,
  onLogout,
}: BarraViewProps) {
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [showNewOrder, setShowNewOrder] = useState(false);
  const [showCashCut, setShowCashCut] = useState(false);
  const [showMenuAdmin, setShowMenuAdmin] = useState(false);
  const [changeModal, setChangeModal] = useState<{ order: OrderFull; mode: 'edit' | 'cancel' } | null>(null);

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('efectivo');
  const [cashInput, setCashInput] = useState('');
  const [transferVerified, setTransferVerified] = useState(false);
  const [payWholeAccount, setPayWholeAccount] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const detailRef = useRef<HTMLElement | null>(null);

  const activeOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          o.prep_status !== 'cancelado' &&
          !(o.prep_status === 'entregado' && o.payment_status === 'pagado'),
      ),
    [orders],
  );

  const selectedOrder =
    orders.find((o) => o.id === selectedOrderId) || activeOrders[0] || orders[0] || null;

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
    const agua = catalog?.items.find((i) => i.name.toLowerCase().includes('agua fresca'));
    const grp = agua?.presentation_groups.find((g) => g.name.toLowerCase().includes('sabor'));
    return grp?.options.filter((o) => !o.is_active).map((o) => `Agua de ${o.label}`) || [];
  }, [catalog]);

  const targetAmount =
    payWholeAccount && accountPendingOrders.length > 1
      ? accountPendingTotal
      : selectedOrder?.total_amount || 0;
  const parsedCash = Number(cashInput || 0);
  const changePreview =
    paymentMethod === 'efectivo' && parsedCash >= targetAmount
      ? parsedCash - targetAmount
      : null;

  function cardStyle(order: OrderFull, isSelected: boolean): string {
    let bg = 'bg-white border-slate-200';
    if (order.prep_status === 'listo') bg = 'bg-shalom-lime-soft border-shalom-lime/60';
    else if (order.prep_status === 'en_preparacion') bg = 'bg-shalom-amber-soft border-amber-300';
    else if (order.prep_status === 'cancelado') bg = 'bg-red-50 border-red-200 opacity-75';
    return `${bg} ${isSelected ? 'ring-2 ring-shalom-cyan shadow-md' : 'hover:shadow-sm'}`;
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

  return (
    <div className="flex-1 flex flex-col bg-shalom-surface min-h-0">
      {/* Encabezado oscuro (mockup 1) */}
      <header className="sticky top-0 z-20 shrink-0 bg-shalom-obsidian text-white px-3 sm:px-4 py-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src="/logo-shalom.jpg"
            alt="Shalom"
            className="w-9 h-9 rounded-lg object-cover ring-1 ring-shalom-cyan/50 shrink-0"
          />
          <h1 className="text-lg sm:text-xl font-extrabold tracking-tight truncate">Barra y caja</h1>
        </div>
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          <span className="text-sm font-medium text-shalom-cyan hidden sm:inline truncate max-w-[160px]">
            {session.user.name}
          </span>
          <button
            type="button"
            onClick={onLogout}
            className="h-9 px-3 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold flex items-center gap-1.5"
          >
            <LogOut className="w-4 h-4" />
            <span className="hidden sm:inline">Salir</span>
          </button>
        </div>
      </header>

      {/* Split-view tablet/laptop/TV a pantalla completa */}
      <div className="flex-1 grid grid-cols-1 md:grid-cols-12 gap-4 lg:gap-6 p-3 sm:p-4 lg:px-6 w-full safe-pb-lg">
        {/* Columna izquierda: botones y lista de comandas */}
        <aside className="md:col-span-5 lg:col-span-4 space-y-3 min-w-0">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setShowNewOrder(true)}
              className="flex-1 min-w-[140px] h-11 px-4 rounded-xl bg-shalom-obsidian hover:bg-shalom-deep text-white text-sm font-bold flex items-center justify-center gap-1.5 shadow-sm"
            >
              <Plus className="w-4 h-4 text-shalom-cyan shrink-0" />
              Nuevo pedido
            </button>
            <button
              type="button"
              onClick={() => setShowCashCut(true)}
              className="h-11 px-3 sm:px-4 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-shalom-obsidian text-sm font-bold"
            >
              Corte de caja
            </button>
            <button
              type="button"
              onClick={() => setShowMenuAdmin(true)}
              className="h-11 px-3 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-shalom-obsidian text-sm font-bold flex items-center gap-1"
              title="Administrar menú"
            >
              <Settings className="w-4 h-4 text-shalom-cyan-dark shrink-0" />
              Menú
            </button>
          </div>

          <div className="space-y-2.5 max-h-[50dvh] md:max-h-[calc(100dvh-11rem)] overflow-y-auto pr-0.5">
            {activeOrders.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-6 text-center text-sm text-slate-500">
                No hay comandas activas por ahora.
              </div>
            ) : (
              activeOrders.map((order) => (
                <button
                  key={order.id}
                  type="button"
                  onClick={() => {
                    setSelectedOrderId(order.id);
                    setPayWholeAccount(false);
                    setCashInput('');
                    setTransferVerified(false);
                    setFeedback(null);
                    if (window.innerWidth < 768) {
                      setTimeout(() => {
                        detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }, 50);
                    }
                  }}
                  className={`w-full text-left rounded-2xl border p-4 transition ${cardStyle(
                    order,
                    selectedOrder?.id === order.id,
                  )}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-lg font-extrabold text-shalom-obsidian">
                      {formatFolio(order.folio)}
                    </span>
                    <span className="text-xs font-extrabold text-shalom-obsidian">
                      {prepStatusLabel(order.prep_status)}
                    </span>
                  </div>
                  <p className="text-sm font-medium text-slate-700 mt-0.5">
                    {order.customer_name} · {serviceLabel(order.service_type, order.table_number)}
                  </p>
                  <div className="flex items-center justify-between mt-1">
                    <span className="text-xs text-slate-600 font-medium">
                      {order.payment_status === 'pagado'
                        ? `Pagado · ${paymentMethodLabel(order.payment?.method)}`
                        : 'Pendiente de pago'}
                    </span>
                    {(order.has_out_of_stock_alert || order.change_pending) && (
                      <AlertTriangle className="w-4 h-4 text-shalom-orange" />
                    )}
                  </div>
                </button>
              ))
            )}

            {/* Tarjeta Agotado hoy (mockup 1) */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-sm font-extrabold text-shalom-obsidian">Agotado hoy</p>
              {outOfStock.length === 0 && outOfStockAguas.length === 0 ? (
                <p className="text-xs text-emerald-700 font-medium mt-1">
                  Todo disponible en barra fría.
                </p>
              ) : (
                <p className="text-sm font-bold text-red-700 mt-1">
                  {[...outOfStock.map((i) => i.name), ...outOfStockAguas].join(', ')}
                </p>
              )}
            </div>
          </div>
        </aside>

        {/* Columna derecha: detalle de comanda y cobro (mockup 1) */}
        <section ref={detailRef} className="md:col-span-7 lg:col-span-8 min-w-0 scroll-mt-16">
          {selectedOrder ? (
            <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-4 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-2xl sm:text-3xl font-black text-shalom-obsidian break-words">
                    {formatFolio(selectedOrder.folio)} · {selectedOrder.customer_name}
                  </h2>
                  <p className="text-sm text-slate-600 mt-1">
                    {serviceLabel(selectedOrder.service_type, selectedOrder.table_number)} ·{' '}
                    {formatShortDate(selectedOrder.created_at)} ·{' '}
                    {formatTime(selectedOrder.created_at)} ·{' '}
                    <span className="font-semibold text-shalom-obsidian">
                      {prepStatusLabel(selectedOrder.prep_status)}
                    </span>
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  {selectedOrder.prep_status === 'listo' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDeliver(selectedOrder.id)}
                      className="h-10 px-4 rounded-xl bg-shalom-lime text-shalom-dark text-sm font-extrabold flex items-center gap-1.5"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      Marcar entregado
                    </button>
                  )}
                  {(selectedOrder.prep_status === 'en_cola' ||
                    selectedOrder.prep_status === 'en_preparacion') && (
                    <button
                      type="button"
                      onClick={() => setChangeModal({ order: selectedOrder, mode: 'edit' })}
                      className="h-10 px-3 rounded-xl border border-slate-300 text-slate-700 text-xs font-bold flex items-center gap-1"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Cambio
                    </button>
                  )}
                  {selectedOrder.prep_status !== 'entregado' &&
                    selectedOrder.prep_status !== 'cancelado' && (
                      <button
                        type="button"
                        onClick={() => setChangeModal({ order: selectedOrder, mode: 'cancel' })}
                        className="h-10 px-3 rounded-xl border border-red-200 text-red-700 bg-red-50 text-xs font-bold flex items-center gap-1"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Cancelar
                      </button>
                    )}
                </div>
              </div>

              {selectedOrder.has_out_of_stock_alert && (
                <div className="rounded-2xl bg-red-50 border border-red-300 px-4 py-2.5 text-sm font-bold text-red-800 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  Alerta: esta comanda contiene un ingrediente agotado.
                </div>
              )}

              {selectedOrder.change_summary && (
                <div className="rounded-2xl bg-orange-50 border border-orange-300 px-4 py-2.5 text-sm font-semibold text-orange-950">
                  <strong>Cambio solicitado:</strong> {selectedOrder.change_summary}{' '}
                  {selectedOrder.change_pending && '(esperando confirmación de cocina)'}
                </div>
              )}

              {/* Platillos */}
              <div className="divide-y divide-slate-100 border-t border-b border-shalom-obsidian/70">
                {selectedOrder.items.map((item) => (
                  <div key={item.id} className="py-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-base sm:text-lg font-bold text-shalom-obsidian break-words">
                        {item.quantity} × {item.item_name_snapshot}{' '}
                        {item.size_name_snapshot !== 'Único' ? item.size_name_snapshot.toLowerCase() : ''}
                        {item.unit_price_snapshot > 0 && (
                          <span className="font-normal text-slate-600 text-base">
                            {' '}
                            ({formatCurrency(item.unit_price_snapshot)} c/u)
                          </span>
                        )}
                      </p>
                      {(item.modifiers_snapshot.length > 0 ||
                        item.presentations_snapshot.length > 0) && (
                        <p className="text-sm text-slate-500 mt-0.5">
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
                    <span className="text-lg font-extrabold text-shalom-obsidian shrink-0">
                      {formatCurrency(item.line_total)}
                    </span>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xl sm:text-2xl font-medium text-shalom-obsidian">
                  {payWholeAccount && accountPendingOrders.length > 1
                    ? `Total cuenta (${accountPendingOrders.length} órdenes)`
                    : 'Total'}
                </span>
                <span className="text-2xl sm:text-3xl font-black text-shalom-obsidian">
                  {formatCurrency(targetAmount)}
                </span>
              </div>

              {feedback && (
                <div
                  className={`rounded-2xl px-4 py-3 text-sm font-bold ${
                    feedback.type === 'ok'
                      ? 'bg-shalom-lime-soft border border-shalom-lime text-emerald-950'
                      : 'bg-red-50 border border-red-300 text-red-800'
                  }`}
                >
                  {feedback.text}
                </div>
              )}

              {/* Bloque de pago (mockup 1) */}
              {selectedOrder.payment_status === 'pendiente' &&
              selectedOrder.prep_status !== 'cancelado' ? (
                <div className="space-y-4 pt-1">
                  {accountPendingOrders.length > 1 && (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setPayWholeAccount(false)}
                        className={`h-10 px-4 rounded-xl text-sm font-bold border ${
                          !payWholeAccount
                            ? 'bg-shalom-cyan text-white border-shalom-cyan-dark'
                            : 'bg-white text-slate-700 border-slate-300'
                        }`}
                      >
                        Solo esta orden ({formatCurrency(selectedOrder.total_amount)})
                      </button>
                      <button
                        type="button"
                        onClick={() => setPayWholeAccount(true)}
                        className={`h-10 px-4 rounded-xl text-sm font-bold border ${
                          payWholeAccount
                            ? 'bg-shalom-cyan text-white border-shalom-cyan-dark'
                            : 'bg-white text-slate-700 border-slate-300'
                        }`}
                      >
                        Cobrar cuenta completa ({accountPendingOrders.length} órdenes ·{' '}
                        {formatCurrency(accountPendingTotal)})
                      </button>
                    </div>
                  )}

                  <div className="space-y-2.5">
                    <p className="text-sm font-bold text-shalom-obsidian">Marcar como pagado</p>
                    <div className="flex flex-wrap gap-2.5">
                      <button
                        type="button"
                        onClick={() => setPaymentMethod('efectivo')}
                        className={`h-11 px-5 rounded-xl text-sm font-bold border transition ${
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
                        className={`h-11 px-5 rounded-xl text-sm font-bold border transition ${
                          paymentMethod === 'transferencia'
                            ? 'bg-shalom-obsidian text-white border-shalom-obsidian'
                            : 'bg-white text-shalom-obsidian border-slate-300'
                        }`}
                      >
                        Transferencia
                      </button>
                    </div>

                    {paymentMethod === 'efectivo' ? (
                      <div className="flex flex-wrap items-center gap-3 pt-1">
                        <label className="text-sm font-medium text-slate-600">
                          Recibe $
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          value={cashInput}
                          onChange={(e) => setCashInput(e.target.value)}
                          placeholder={String(targetAmount)}
                          className="w-36 h-11 rounded-xl border border-slate-300 px-3 text-base font-bold text-shalom-obsidian"
                        />
                        {changePreview !== null && (
                          <span className="text-base text-shalom-obsidian">
                            Cambio{' '}
                            <strong className="text-xl font-black">
                              {formatCurrency(changePreview)}
                            </strong>
                          </span>
                        )}
                      </div>
                    ) : (
                      <label className="flex items-center gap-2.5 text-sm font-semibold text-slate-800 pt-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={transferVerified}
                          onChange={(e) => setTransferVerified(e.target.checked)}
                          className="w-5 h-5 rounded accent-shalom-cyan"
                        />
                        Confirmo que verifiqué la transferencia en la cuenta
                      </label>
                    )}
                  </div>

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
              ) : selectedOrder.payment_status === 'pagado' ? (
                <div className="rounded-2xl bg-shalom-lime-soft border border-shalom-lime p-4 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-emerald-950">
                    Pagado · {paymentMethodLabel(selectedOrder.payment?.method)}
                  </span>
                  {selectedOrder.payment?.method === 'efectivo' &&
                    selectedOrder.payment.change_given !== null && (
                      <span className="text-sm font-semibold text-emerald-900">
                        Cambio entregado: {formatCurrency(selectedOrder.payment.change_given)}
                      </span>
                    )}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="bg-white rounded-3xl border border-slate-200 p-12 text-center text-slate-500">
              Selecciona una comanda o presiona <strong>+ Nuevo pedido</strong> para comenzar.
            </div>
          )}
        </section>
      </div>

      {/* Modal Nuevo pedido */}
      {showNewOrder && catalog && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-0 sm:p-4">
          <div className="bg-shalom-surface w-full h-[100dvh] sm:h-[92dvh] sm:max-w-4xl lg:max-w-5xl sm:rounded-3xl overflow-hidden flex flex-col shadow-2xl">
            <div className="shrink-0 bg-shalom-obsidian text-white px-5 py-3.5 flex items-center justify-between">
              <h2 className="text-lg font-extrabold">Nuevo pedido</h2>
              <span className="text-xs text-shalom-cyan font-semibold">Barra</span>
            </div>
            <div className="flex-1 min-h-0">
              <NewOrderPanel
                sessionToken={session.session_token}
                catalog={catalog}
                openAccounts={openAccounts}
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
        <CashCutModal sessionToken={session.session_token} onClose={() => setShowCashCut(false)} />
      )}

      {showMenuAdmin && catalog && (
        <MenuAdminModal
          sessionToken={session.session_token}
          catalog={catalog}
          onChanged={onRefresh}
          onClose={() => setShowMenuAdmin(false)}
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
