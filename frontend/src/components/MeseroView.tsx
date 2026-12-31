import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  LogOut,
  PlusCircle,
  Printer,
  Receipt,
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
  formatTime,
  paymentMethodLabel,
  prepStatusLabel,
  serviceLabel,
} from '../lib/format';
import { playAlert } from '../lib/sound';
import { BranchShiftSelector } from './BranchShiftSelector';
import { CashCutModal } from './CashCutModal';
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

interface MeseroViewProps {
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

export function MeseroView({
  session,
  locations,
  activeLocation,
  catalog,
  orders,
  openAccounts,
  onShiftChanged,
  onRefresh,
  onLogout,
}: MeseroViewProps) {
  const [tab, setTab] = useState<'nuevo' | 'pedidos'>('nuevo');
  const [filter, setFilter] = useState<'todas' | 'listas' | 'cobrar'>('todas');
  const [showCashCut, setShowCashCut] = useState(false);
  const [printRequest, setPrintRequest] = useState<{
    orderId: string;
    mode: 'cliente' | 'cocina';
    autoHint?: boolean;
  } | null>(null);
  const canPickShift = session.user.name.trim().toLowerCase() === 'alo';
  const canViewCashCut = Boolean(activeLocation?.is_express);
  const canPrintTickets = Boolean(activeLocation?.is_express);
  const printOrder = printRequest ? orders.find((o) => o.id === printRequest.orderId) || null : null;
  const [detailOrderId, setDetailOrderId] = useState<string | null>(null);
  const [payingOrder, setPayingOrder] = useState<OrderFull | null>(null);
  const [payWhole, setPayWhole] = useState(false);
  const [method, setMethod] = useState<PaymentMethod>('efectivo');
  const [cashInput, setCashInput] = useState('');
  const [transferVerified, setTransferVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [changeModal, setChangeModal] = useState<{ order: OrderFull; mode: 'edit' | 'cancel' } | null>(null);

  useBackHandler(() => {
    if (changeModal) {
      setChangeModal(null);
      return true;
    }
    if (payingOrder) {
      setPayingOrder(null);
      return true;
    }
    if (detailOrderId) {
      setDetailOrderId(null);
      return true;
    }
    if (printRequest) {
      setPrintRequest(null);
      return true;
    }
    if (showCashCut) {
      setShowCashCut(false);
      return true;
    }
    if (tab === 'pedidos') {
      setTab('nuevo');
      return true;
    }
    return false;
  }, true);

  const activeOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          o.created_by === session.user.id &&
          o.prep_status !== 'cancelado' &&
          !(o.prep_status === 'entregado' && o.payment_status === 'pagado'),
      ),
    [orders, session.user.id],
  );

  const filteredOrders = useMemo(() => {
    if (filter === 'listas') return activeOrders.filter((o) => o.prep_status === 'listo');
    if (filter === 'cobrar') return activeOrders.filter((o) => o.payment_status === 'pendiente');
    return activeOrders;
  }, [activeOrders, filter]);

  const detailOrder = detailOrderId ? orders.find((o) => o.id === detailOrderId) || null : null;

  const accountPending = payingOrder
    ? orders.filter(
        (o) =>
          o.account_id === payingOrder.account_id &&
          o.prep_status !== 'cancelado' &&
          o.payment_status === 'pendiente',
      )
    : [];
  const accountTotal = accountPending.reduce((s, o) => s + o.total_amount, 0);
  const targetAmount = payWhole && accountPending.length > 1 ? accountTotal : payingOrder?.total_amount || 0;
  const parsedCash = Number(cashInput || 0);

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
    return (
      <span className="px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-sky-100 text-shalom-cyan-dark shrink-0">
        {prepStatusLabel(status)}
      </span>
    );
  }

  async function handleDeliver(orderId: string) {
    setBusy(true);
    try {
      await updateOrderStatusRpc(session.session_token, orderId, 'entregado');
      await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  async function handlePay() {
    if (!payingOrder) return;
    setBusy(true);
    setMsg(null);
    try {
      if (payWhole && accountPending.length > 1) {
        const res = await payAccountRpc({
          sessionToken: session.session_token,
          accountId: payingOrder.account_id,
          method,
          cashReceived: method === 'efectivo' ? parsedCash : undefined,
          transferVerified: method === 'transferencia' ? transferVerified : false,
        });
        setMsg(
          method === 'efectivo'
            ? `Cuenta cobrada. Cambio: ${formatCurrency(res.change_given)}`
            : 'Cuenta cobrada por transferencia.',
        );
      } else {
        const res = await recordPaymentRpc({
          sessionToken: session.session_token,
          orderId: payingOrder.id,
          method,
          cashReceived: method === 'efectivo' ? parsedCash : undefined,
          transferVerified: method === 'transferencia' ? transferVerified : false,
        });
        setMsg(
          method === 'efectivo'
            ? `Cobrado. Cambio: ${formatCurrency(res.change_given)}`
            : 'Pagado por transferencia.',
        );
      }
      playAlert('ready');
      setPayingOrder(null);
      setDetailOrderId(null);
      setCashInput('');
      setTransferVerified(false);
      setPayWhole(false);
      await onRefresh();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Error al cobrar.');
    } finally {
      setBusy(false);
    }
  }

  async function handleStartShift(locationId: string) {
    setBusy(true);
    setMsg(null);
    try {
      const res = await setStaffShiftRpc(session.session_token, true, locationId);
      onShiftChanged(res.on_shift, res.location_id || locationId);
      await onRefresh();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Error al iniciar turno.');
    } finally {
      setBusy(false);
    }
  }

  async function handleEndShift() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await setStaffShiftRpc(session.session_token, false, activeLocation?.id);
      onShiftChanged(res.on_shift, res.location_id || activeLocation?.id);
      await onRefresh();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Error al terminar turno.');
    } finally {
      setBusy(false);
    }
  }

  if (canPickShift && !session.user.on_shift) {
    return (
      <BranchShiftSelector
        title="Mesero"
        session={session}
        locations={locations}
        activeLocation={activeLocation}
        busy={busy}
        error={msg}
        onConfirm={(locId) => void handleStartShift(locId)}
        onLogout={onLogout}
      />
    );
  }

  return (
    <div className="flex-1 flex flex-col bg-shalom-surface min-h-0">
      <div className="sticky top-0 z-20 shrink-0">
        <header className="bg-shalom-obsidian text-white px-3 sm:px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/logo-shalom.jpg"
              alt="Shalom"
              className="w-8 h-8 rounded-lg object-cover ring-1 ring-shalom-cyan/50 shrink-0"
            />
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-extrabold leading-tight truncate">
                {tab === 'nuevo' ? 'Nuevo pedido' : 'Pedidos activos'}
              </h1>
              <p className="text-[11px] text-shalom-cyan font-medium truncate">
                Bienvenido, <strong className="text-white">{session.user.name}</strong>
                {activeLocation ? ` · ${activeLocation.name}` : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {canViewCashCut && (
              <button
                type="button"
                onClick={() => setShowCashCut(true)}
                className="h-9 px-2.5 sm:px-3 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold flex items-center gap-1"
                title="Corte de caja"
              >
                <Receipt className="w-4 h-4 text-shalom-cyan" />
                <span className="hidden sm:inline">Corte</span>
              </button>
            )}
            {canPickShift && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleEndShift()}
                className="h-9 px-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold"
                title="Terminar turno y cambiar sucursal"
              >
                <span className="hidden sm:inline">Terminar turno</span>
                <span className="sm:hidden">Turno</span>
              </button>
            )}
            <button
              type="button"
              onClick={onLogout}
              className="h-9 px-3 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold flex items-center gap-1"
              title="Salir"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden sm:inline">Salir</span>
            </button>
          </div>
        </header>

        {/* Tabs siempre visibles (Nuevo pedido intacto) */}
        <div className="bg-white border-b border-slate-200 px-3 sm:px-4 py-2 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setTab('nuevo')}
            className={`h-11 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition ${
              tab === 'nuevo' ? 'bg-shalom-obsidian text-white' : 'bg-slate-100 text-slate-700'
            }`}
          >
            <PlusCircle className="w-4 h-4 shrink-0" />
            Nuevo pedido
          </button>
          <button
            type="button"
            onClick={() => setTab('pedidos')}
            className={`h-11 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition ${
              tab === 'pedidos' ? 'bg-shalom-obsidian text-white' : 'bg-slate-100 text-slate-700'
            }`}
          >
            <ClipboardList className="w-4 h-4 shrink-0" />
            Pedidos ({activeOrders.length})
          </button>
        </div>
      </div>

      {tab === 'nuevo' && catalog ? (
        <div className="flex-1 flex flex-col min-h-0 w-full">
          <NewOrderPanel
            sessionToken={session.session_token}
            catalog={catalog}
            openAccounts={openAccounts}
            locationId={activeLocation?.id}
            defaultServiceType={activeLocation?.is_express ? 'para_llevar' : 'comer_aqui'}
            onOrderCreated={async (_folio, orderId) => {
              await onRefresh();
              if (canPrintTickets && orderId) {
                setTab('pedidos');
                setPrintRequest({ orderId, mode: 'cocina', autoHint: true });
              }
            }}
          />
        </div>
      ) : (
        <main className="flex-1 p-3 sm:p-4 lg:p-6 w-full space-y-3 overflow-y-auto safe-pb-lg">
          {msg && (
            <div className="rounded-2xl bg-shalom-lime-soft border border-shalom-lime text-emerald-950 px-4 py-2.5 text-sm font-bold">
              {msg}
            </div>
          )}

          {/* Filtros rápidos */}
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['todas', `Todas (${activeOrders.length})`],
                ['listas', 'Listas'],
                ['cobrar', 'Por cobrar'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setFilter(k)}
                className={`h-9 px-3.5 rounded-full text-xs font-bold border transition ${
                  filter === k
                    ? 'bg-shalom-obsidian text-white border-shalom-obsidian'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {filteredOrders.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">
              No hay pedidos en este filtro.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 sm:gap-4">
              {filteredOrders.map((o) => (
                <div
                  key={o.id}
                  onClick={() => setDetailOrderId(o.id)}
                  className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 cursor-pointer transition hover:shadow-md ${
                    o.prep_status === 'listo'
                      ? 'bg-shalom-lime-soft border-shalom-lime/60'
                      : o.prep_status === 'en_preparacion'
                        ? 'bg-shalom-amber-soft border-amber-300'
                        : 'bg-white border-slate-200'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xl font-black text-shalom-obsidian">
                        {formatFolio(o.folio)}
                      </span>
                      {statusBadge(o.prep_status)}
                    </div>
                    <p className="text-sm font-bold text-slate-800 break-words">
                      {serviceLabel(o.service_type, o.table_number)} · {o.customer_name}
                    </p>
                    <p className="text-xs text-slate-600">
                      {o.items.length} platillo(s) ·{' '}
                      {o.payment_status === 'pagado' ? 'Pagado' : 'Por cobrar'} ·{' '}
                      <strong>{formatCurrency(o.total_amount)}</strong>
                    </p>
                    {o.has_out_of_stock_alert && (
                      <p className="text-xs font-bold text-red-700 flex items-center gap-1 pt-0.5">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Ingrediente agotado
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-black/10">
                    <div className="flex items-center gap-1.5">
                      {o.prep_status === 'listo' ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDeliver(o.id);
                          }}
                          className="h-9 px-3 rounded-xl bg-shalom-lime text-shalom-dark text-xs font-extrabold flex items-center gap-1"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          Entregar
                        </button>
                      ) : o.payment_status === 'pendiente' ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPayingOrder(o);
                            setPayWhole(false);
                            setCashInput('');
                            setTransferVerified(false);
                          }}
                          className="h-9 px-3 rounded-xl bg-shalom-obsidian text-white text-xs font-bold"
                        >
                          Cobrar
                        </button>
                      ) : (
                        <span className="text-xs text-emerald-800 font-bold">Pagado</span>
                      )}
                      {canPrintTickets && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPrintRequest({ orderId: o.id, mode: 'cliente' });
                          }}
                          className="h-9 px-2.5 rounded-xl bg-sky-50 border border-shalom-cyan text-shalom-obsidian text-xs font-bold flex items-center gap-1"
                          title="Imprimir ticket"
                        >
                          <Printer className="w-3.5 h-3.5 text-shalom-cyan-dark" />
                          Ticket
                        </button>
                      )}
                    </div>
                    <span className="text-xs font-semibold text-slate-600 shrink-0">
                      Ver · {formatTime(o.created_at)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </main>
      )}

      {/* Modal detalle de comanda (con todas las opciones) */}
      {detailOrder && !payingOrder && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[90dvh] flex flex-col">
            <div className="shrink-0 bg-shalom-obsidian text-white px-5 py-4 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-extrabold">
                  {formatFolio(detailOrder.folio)} · {detailOrder.customer_name}
                </h3>
                <p className="text-xs text-shalom-cyan">
                  {serviceLabel(detailOrder.service_type, detailOrder.table_number)} ·{' '}
                  {formatTime(detailOrder.created_at)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailOrderId(null)}
                className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 safe-pb">
              <div className="flex items-center justify-between">
                {statusBadge(detailOrder.prep_status)}
                <span className="text-xs font-bold text-slate-600">
                  {detailOrder.payment_status === 'pagado'
                    ? `Pagado · ${paymentMethodLabel(detailOrder.payment?.method)}`
                    : 'Pendiente de pago'}
                </span>
              </div>

              <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden">
                {detailOrder.items.map((item) => (
                  <div key={item.id} className="p-3.5 flex justify-between gap-2 bg-white text-sm">
                    <div>
                      <p className="font-bold text-shalom-obsidian">
                        {item.quantity} × {item.item_name_snapshot}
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
                    <strong className="shrink-0">{formatCurrency(item.line_total)}</strong>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between font-black text-xl">
                <span>Total</span>
                <span>{formatCurrency(detailOrder.total_amount)}</span>
              </div>

              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  {detailOrder.prep_status === 'listo' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        await handleDeliver(detailOrder.id);
                        setDetailOrderId(null);
                      }}
                      className="h-11 rounded-xl bg-shalom-lime text-shalom-dark font-extrabold text-sm flex items-center justify-center gap-1"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      Entregado
                    </button>
                  )}
                  {detailOrder.payment_status === 'pendiente' && (
                    <button
                      type="button"
                      onClick={() => {
                        setPayingOrder(detailOrder);
                        setPayWhole(false);
                        setCashInput('');
                        setTransferVerified(false);
                      }}
                      className={`${
                        detailOrder.prep_status === 'listo' ? '' : 'col-span-2'
                      } h-11 rounded-xl bg-shalom-obsidian text-white font-extrabold text-sm`}
                    >
                      Cobrar
                    </button>
                  )}
                </div>

                {canPrintTickets && (
                  <button
                    type="button"
                    onClick={() => setPrintRequest({ orderId: detailOrder.id, mode: 'cliente' })}
                    className="w-full h-11 rounded-xl bg-sky-50 border border-shalom-cyan text-shalom-obsidian font-extrabold text-sm flex items-center justify-center gap-1.5"
                  >
                    <Printer className="w-4 h-4 text-shalom-cyan-dark" />
                    Imprimir ticket (58 mm)
                  </button>
                )}

                {detailOrder.prep_status !== 'entregado' &&
                  detailOrder.prep_status !== 'cancelado' && (
                    <div className="grid grid-cols-2 gap-2">
                      {detailOrder.prep_status === 'en_cola' ||
                      detailOrder.prep_status === 'en_preparacion' ? (
                        <button
                          type="button"
                          onClick={() => setChangeModal({ order: detailOrder, mode: 'edit' })}
                          className="h-10 rounded-xl border border-slate-300 text-slate-700 font-bold text-xs"
                        >
                          Solicitar cambio
                        </button>
                      ) : (
                        <div />
                      )}
                      <button
                        type="button"
                        onClick={() => setChangeModal({ order: detailOrder, mode: 'cancel' })}
                        className="h-10 rounded-xl bg-red-50 border border-red-200 text-red-700 font-bold text-xs"
                      >
                        Cancelar
                      </button>
                    </div>
                  )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal de cobro rápido */}
      {payingOrder && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white rounded-t-3xl sm:rounded-3xl w-full max-w-sm p-5 space-y-4 shadow-2xl safe-pb">
            <h3 className="text-xl font-black text-shalom-obsidian">
              Cobrar {formatFolio(payingOrder.folio)}
            </h3>

            {accountPending.length > 1 && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setPayWhole(false)}
                  className={`h-10 rounded-xl text-xs font-bold border ${
                    !payWhole ? 'bg-shalom-cyan text-white border-shalom-cyan-dark' : 'border-slate-300'
                  }`}
                >
                  Solo orden ({formatCurrency(payingOrder.total_amount)})
                </button>
                <button
                  type="button"
                  onClick={() => setPayWhole(true)}
                  className={`h-10 rounded-xl text-xs font-bold border ${
                    payWhole ? 'bg-shalom-cyan text-white border-shalom-cyan-dark' : 'border-slate-300'
                  }`}
                >
                  Cuenta ({formatCurrency(accountTotal)})
                </button>
              </div>
            )}

            <p className="text-2xl font-black text-shalom-obsidian text-center">
              {formatCurrency(targetAmount)}
            </p>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMethod('efectivo')}
                className={`h-11 rounded-xl text-sm font-bold border ${
                  method === 'efectivo'
                    ? 'bg-shalom-obsidian text-white border-shalom-obsidian'
                    : 'border-slate-300'
                }`}
              >
                Efectivo
              </button>
              <button
                type="button"
                onClick={() => setMethod('transferencia')}
                className={`h-11 rounded-xl text-sm font-bold border ${
                  method === 'transferencia'
                    ? 'bg-shalom-obsidian text-white border-shalom-obsidian'
                    : 'border-slate-300'
                }`}
              >
                Transferencia
              </button>
            </div>

            {method === 'efectivo' ? (
              <div className="space-y-1">
                <input
                  type="number"
                  min="0"
                  value={cashInput}
                  onChange={(e) => setCashInput(e.target.value)}
                  placeholder={`Recibe $ (mín. ${targetAmount})`}
                  className="w-full h-12 rounded-xl border border-slate-300 px-3 text-base font-bold"
                />
                {parsedCash >= targetAmount && (
                  <p className="text-sm font-bold text-emerald-700 text-center">
                    Cambio: {formatCurrency(parsedCash - targetAmount)}
                  </p>
                )}
              </div>
            ) : (
              <label className="flex items-center gap-2 text-sm font-semibold">
                <input
                  type="checkbox"
                  checked={transferVerified}
                  onChange={(e) => setTransferVerified(e.target.checked)}
                  className="w-5 h-5 accent-shalom-cyan"
                />
                Verifiqué la transferencia
              </label>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPayingOrder(null)}
                className="flex-1 h-12 rounded-2xl bg-slate-100 font-bold text-slate-700"
              >
                Cerrar
              </button>
              <button
                type="button"
                disabled={
                  busy ||
                  (method === 'efectivo' && parsedCash < targetAmount) ||
                  (method === 'transferencia' && !transferVerified)
                }
                onClick={() => void handlePay()}
                className="flex-1 h-12 rounded-2xl bg-shalom-obsidian disabled:bg-slate-300 text-white font-bold"
              >
                {busy ? '...' : 'Confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showCashCut && canViewCashCut && (
        <CashCutModal
          sessionToken={session.session_token}
          locationId={activeLocation?.id}
          locationName={activeLocation?.name}
          onClose={() => setShowCashCut(false)}
        />
      )}

      {printOrder && printRequest && canPrintTickets && (
        <TicketPrintModal
          order={printOrder}
          allOrders={orders}
          locationName={activeLocation?.name || '5ta Poniente'}
          staffName={session.user.name}
          allowKitchenMode={true}
          initialMode={printRequest.mode}
          autoHintKitchen={printRequest.autoHint}
          onClose={() => setPrintRequest(null)}
        />
      )}

      {changeModal && (
        <OrderChangeModal
          sessionToken={session.session_token}
          order={changeModal.order}
          mode={changeModal.mode}
          onChanged={async () => {
            setDetailOrderId(null);
            await onRefresh();
          }}
          onClose={() => setChangeModal(null)}
        />
      )}
    </div>
  );
}
