import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Edit3,
  LogOut,
  PlusCircle,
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
  formatTime,
  prepStatusLabel,
  serviceLabel,
} from '../lib/format';
import { playAlert } from '../lib/sound';
import { NewOrderPanel } from './NewOrderPanel';
import { OrderChangeModal } from './OrderChangeModal';
import type {
  CatalogBundle,
  OpenAccount,
  OrderFull,
  PaymentMethod,
  StaffSession,
} from '../types/domain';

interface MeseroViewProps {
  session: StaffSession;
  catalog: CatalogBundle | null;
  orders: OrderFull[];
  openAccounts: OpenAccount[];
  onRefresh: () => Promise<void>;
  onLogout: () => void;
}

export function MeseroView({
  session,
  catalog,
  orders,
  openAccounts,
  onRefresh,
  onLogout,
}: MeseroViewProps) {
  const [tab, setTab] = useState<'nuevo' | 'pedidos'>('nuevo');
  const [payingOrder, setPayingOrder] = useState<OrderFull | null>(null);
  const [payWhole, setPayWhole] = useState(false);
  const [method, setMethod] = useState<PaymentMethod>('efectivo');
  const [cashInput, setCashInput] = useState('');
  const [transferVerified, setTransferVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [changeModal, setChangeModal] = useState<{ order: OrderFull; mode: 'edit' | 'cancel' } | null>(null);

  const activeOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          o.prep_status !== 'cancelado' &&
          !(o.prep_status === 'entregado' && o.payment_status === 'pagado'),
      ),
    [orders],
  );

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

  return (
    <div className="flex-1 flex flex-col bg-shalom-surface min-h-0">
      <div className="sticky top-0 z-20 shrink-0">
        {/* Encabezado oscuro (mockup 2) */}
        <header className="bg-shalom-obsidian text-white px-3 sm:px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/logo-shalom.jpg"
              alt="Shalom"
              className="w-8 h-8 rounded-lg object-cover ring-1 ring-shalom-cyan/50 shrink-0"
            />
            <h1 className="text-base sm:text-lg font-extrabold truncate">
              {tab === 'nuevo' ? 'Nuevo pedido' : 'Pedidos activos'}
            </h1>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs font-medium text-shalom-cyan truncate max-w-[100px] sm:max-w-none">
              {session.user.name}
            </span>
            <button
              type="button"
              onClick={onLogout}
              className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center"
              title="Salir"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Tabs superiores */}
        <div className="bg-white border-b border-slate-200 px-3 sm:px-4 py-2 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setTab('nuevo')}
            className={`h-11 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition ${
              tab === 'nuevo'
                ? 'bg-shalom-obsidian text-white'
                : 'bg-slate-100 text-slate-700'
            }`}
          >
            <PlusCircle className="w-4 h-4 shrink-0" />
            Nuevo pedido
          </button>
          <button
            type="button"
            onClick={() => setTab('pedidos')}
            className={`h-11 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition ${
              tab === 'pedidos'
                ? 'bg-shalom-obsidian text-white'
                : 'bg-slate-100 text-slate-700'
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
            onOrderCreated={async () => {
              await onRefresh();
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

          {activeOrders.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-slate-500">
              No hay pedidos activos.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 sm:gap-4">
              {activeOrders.map((o) => (
              <div
                key={o.id}
                className={`rounded-2xl border p-4 space-y-2.5 ${
                  o.prep_status === 'listo'
                    ? 'bg-shalom-lime-soft border-shalom-lime/60'
                    : o.prep_status === 'en_preparacion'
                      ? 'bg-shalom-amber-soft border-amber-300'
                      : 'bg-white border-slate-200'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xl font-black text-shalom-obsidian">{formatFolio(o.folio)}</p>
                    <p className="text-sm font-bold text-slate-700 break-words">
                      {serviceLabel(o.service_type, o.table_number)} · {o.customer_name} ·{' '}
                      {formatTime(o.created_at)}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="text-xs font-extrabold text-shalom-obsidian">
                      {prepStatusLabel(o.prep_status)}
                    </span>
                    <p className="text-base font-black text-shalom-obsidian">
                      {formatCurrency(o.total_amount)}
                    </p>
                  </div>
                </div>

                {o.has_out_of_stock_alert && (
                  <p className="text-xs font-bold text-red-700 flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Ingrediente agotado en este pedido
                  </p>
                )}

                <div className="text-xs text-slate-700 space-y-0.5">
                  {o.items.map((item) => (
                    <p key={item.id}>
                      <strong>{item.quantity} ×</strong> {item.item_name_snapshot}
                    </p>
                  ))}
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  {o.prep_status === 'listo' && (
                    <button
                      type="button"
                      onClick={() => void updateOrderStatusRpc(session.session_token, o.id, 'entregado').then(onRefresh)}
                      className="h-10 px-3 rounded-xl bg-shalom-lime text-shalom-dark text-xs font-extrabold flex items-center gap-1"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      Entregado
                    </button>
                  )}
                  {o.payment_status === 'pendiente' && (
                    <button
                      type="button"
                      onClick={() => {
                        setPayingOrder(o);
                        setPayWhole(false);
                        setCashInput('');
                        setTransferVerified(false);
                      }}
                      className="h-10 px-4 rounded-xl bg-shalom-obsidian text-white text-xs font-bold"
                    >
                      Cobrar
                    </button>
                  )}
                  {(o.prep_status === 'en_cola' || o.prep_status === 'en_preparacion') && (
                    <button
                      type="button"
                      onClick={() => setChangeModal({ order: o, mode: 'edit' })}
                      className="h-10 px-3 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-bold flex items-center gap-1"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Cambio
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setChangeModal({ order: o, mode: 'cancel' })}
                    className="h-10 px-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-bold flex items-center gap-1"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    Cancelar
                  </button>
                </div>
              </div>
              ))}
            </div>
          )}
        </main>
      )}

      {/* Modal de cobro rápido */}
      {payingOrder && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl w-full max-w-sm p-5 space-y-4 shadow-2xl">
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
                  className="w-5 h-5"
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
