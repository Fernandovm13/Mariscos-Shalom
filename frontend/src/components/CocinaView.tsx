import { useState } from 'react';
import { AlertTriangle, CheckCircle2, LogOut, MapPin } from 'lucide-react';
import {
  acceptNextOrderRpc,
  confirmOrderChangeRpc,
  setCookShiftRpc,
  updateOrderStatusRpc,
} from '../lib/api';
import { useBackHandler } from '../lib/backGuard';
import { formatFolio, formatTime, serviceLabel } from '../lib/format';
import { playAlert } from '../lib/sound';
import { IngredientsModal } from './IngredientsModal';
import type { CancelledKitchenAlert } from '../hooks/useRestaurantData';
import type { CatalogBundle, KitchenOrder, LocationInfo, StaffSession } from '../types/domain';

interface CocinaViewProps {
  session: StaffSession;
  locations: LocationInfo[];
  activeLocation: LocationInfo | null;
  catalog: CatalogBundle | null;
  kitchenOrders: KitchenOrder[];
  cancelledAlerts?: CancelledKitchenAlert[];
  onDismissCancelledAlert?: (orderId: string) => void;
  activeCooks: number;
  onShiftChanged: (onShift: boolean, locationId?: string) => void;
  onRefresh: () => Promise<void>;
  onLogout: () => void;
}

export function CocinaView({
  session,
  locations,
  activeLocation,
  catalog,
  kitchenOrders,
  cancelledAlerts = [],
  onDismissCancelledAlert,
  activeCooks,
  onShiftChanged,
  onRefresh,
  onLogout,
}: CocinaViewProps) {
  const [busy, setBusy] = useState(false);
  const [showIngredients, setShowIngredients] = useState(false);
  const [selectedLocId, setSelectedLocId] = useState<string>(
    activeLocation?.id || session.user.current_location_id || '',
  );
  const [msg, setMsg] = useState<string | null>(null);

  useBackHandler(() => {
    if (showIngredients) {
      setShowIngredients(false);
      return true;
    }
    return false;
  }, true);

  const myActiveOrder = kitchenOrders.find(
    (o) => o.prep_status === 'en_preparacion' && o.assigned_cook_id === session.user.id,
  );
  const queuedOrders = kitchenOrders.filter((o) => o.prep_status === 'en_cola');
  const nextInQueue = queuedOrders[0] || null;
  const remainingQueue = myActiveOrder ? queuedOrders : queuedOrders.slice(1);
  const otherCookActive = kitchenOrders.filter(
    (o) => o.prep_status === 'en_preparacion' && o.assigned_cook_id !== session.user.id,
  );

  const primaryOrder: KitchenOrder | null = myActiveOrder || nextInQueue;
  const outCount = catalog?.ingredients.filter((i) => !i.is_available).length || 0;

  async function handleStartShift() {
    const locId = selectedLocId || activeLocation?.id || locations[0]?.id;
    if (!locId) {
      setMsg('Selecciona una sucursal antes de iniciar tu turno.');
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const res = await setCookShiftRpc(session.session_token, true, locId);
      onShiftChanged(res.on_shift, res.location_id || locId);
      await onRefresh();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Error al iniciar turno.');
    } finally {
      setBusy(false);
    }
  }

  async function handleEndShift() {
    if (myActiveOrder) {
      setMsg('Marca como Lista tu comanda actual antes de terminar el turno.');
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const res = await setCookShiftRpc(session.session_token, false, activeLocation?.id);
      onShiftChanged(res.on_shift, res.location_id);
      setSelectedLocId(activeLocation?.id || '');
      await onRefresh();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Error al terminar turno.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAcceptNext() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await acceptNextOrderRpc(session.session_token, activeLocation?.id);
      if (!res.accepted) {
        setMsg(res.reason || 'No hay pedidos en cola.');
      } else {
        playAlert('new_order');
      }
      await onRefresh();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'No se pudo aceptar la comanda.');
      playAlert('warning');
    } finally {
      setBusy(false);
    }
  }

  async function handleMarkReady(orderId: string) {
    setBusy(true);
    setMsg(null);
    try {
      await updateOrderStatusRpc(session.session_token, orderId, 'listo');
      playAlert('ready');
      await onRefresh();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'No se pudo marcar lista.');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmChange(orderId: string) {
    setBusy(true);
    try {
      await confirmOrderChangeRpc(session.session_token, orderId);
      await onRefresh();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Error al confirmar cambio.');
    } finally {
      setBusy(false);
    }
  }

  // Pantalla de inicio de turno: elegir sucursal antes de ver/aceptar comandas
  if (!session.user.on_shift) {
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
              <h1 className="text-base sm:text-lg font-extrabold leading-tight truncate">
                Cocina · barra fría
              </h1>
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

            {msg && (
              <div className="rounded-xl bg-red-50 border border-red-300 text-red-800 px-3.5 py-2.5 text-sm font-semibold text-center">
                {msg}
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
              onClick={() => void handleStartShift()}
              className="w-full h-14 rounded-2xl bg-shalom-lime hover:brightness-95 disabled:bg-slate-300 text-shalom-dark text-lg font-black shadow-sm active:scale-[0.98] transition"
            >
              {busy
                ? 'Iniciando turno...'
                : `Iniciar turno en ${chosenLoc?.name || 'sucursal'}`}
            </button>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col bg-shalom-surface min-h-0">
      {/* Encabezado limpio sin switch de sucursal mientras trabaja */}
      <header className="sticky top-0 z-20 shrink-0 bg-shalom-obsidian text-white px-3 sm:px-4 py-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src="/logo-shalom.jpg"
            alt="Shalom"
            className="w-9 h-9 rounded-lg object-cover ring-1 ring-shalom-cyan/50 shrink-0"
          />
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-extrabold leading-tight truncate">
              Cocina · barra fría
            </h1>
            <p className="text-[11px] text-shalom-cyan font-medium truncate">
              Bienvenido, <strong className="text-white">{session.user.name}</strong> ·{' '}
              {activeLocation ? `${activeLocation.name} · ` : ''}
              {activeCooks === 1 ? '1 en turno' : `${activeCooks} en turno`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowIngredients(true)}
            className={`h-9 px-2.5 sm:px-3 rounded-xl text-xs font-bold transition ${
              outCount > 0
                ? 'bg-red-500/30 border border-red-400/60 text-red-100 hover:bg-red-500/40'
                : 'bg-white/10 hover:bg-white/20 text-white'
            }`}
          >
            Agotados{outCount > 0 ? ` (${outCount})` : ''}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleEndShift()}
            className="h-9 px-3 rounded-xl text-xs font-extrabold bg-white/15 hover:bg-white/25 text-white border border-white/20 transition"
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

      <main className="flex-1 p-3 sm:p-5 lg:p-6 w-full flex flex-col gap-4 safe-pb-lg">
        {cancelledAlerts.length > 0 && (
          <div className="space-y-2">
            {cancelledAlerts.map((alert) => (
              <div
                key={alert.id}
                className="rounded-2xl bg-red-600 text-white px-4 py-3.5 shadow-lg flex flex-wrap items-center justify-between gap-3"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <AlertTriangle className="w-6 h-6 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-sm sm:text-base font-black uppercase">
                      Comanda cancelada: {formatFolio(alert.folio)} · {alert.customer_name}
                    </p>
                    <p className="text-xs sm:text-sm text-red-100 font-semibold">
                      Ya no preparar.
                      {alert.cancel_reason ? ` Motivo: ${alert.cancel_reason}` : ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onDismissCancelledAlert?.(alert.id)}
                  className="h-9 px-4 rounded-xl bg-white text-red-700 text-xs font-black shrink-0 hover:bg-red-50"
                >
                  Entendido
                </button>
              </div>
            ))}
          </div>
        )}

        {msg && (
          <div className="rounded-2xl bg-red-50 border border-red-300 text-red-800 px-4 py-2.5 text-sm font-bold">
            {msg}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-6 items-start">
          <div
            className={
              remainingQueue.length > 0 || otherCookActive.length > 0
                ? 'lg:col-span-8'
                : 'lg:col-span-12 max-w-4xl w-full mx-auto'
            }
          >
            {primaryOrder ? (
              <div className="bg-white rounded-3xl border-2 border-slate-200 shadow-sm p-5 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-4xl font-black text-shalom-obsidian tracking-tight">
                      {formatFolio(primaryOrder.folio)}
                    </h2>
                    <p className="text-base sm:text-lg font-extrabold text-shalom-obsidian mt-0.5 break-words">
                      {serviceLabel(primaryOrder.service_type, primaryOrder.table_number).toUpperCase()}{' '}
                      · {primaryOrder.customer_name} · {formatTime(primaryOrder.created_at)}
                    </p>
                  </div>
                  <span
                    className={`px-3 py-1 rounded-full text-xs font-extrabold uppercase shrink-0 ${
                      primaryOrder.prep_status === 'en_preparacion'
                        ? 'bg-shalom-amber text-shalom-obsidian'
                        : 'bg-sky-100 text-shalom-cyan-dark'
                    }`}
                  >
                    {primaryOrder.prep_status === 'en_preparacion' ? 'Preparando' : 'Siguiente'}
                  </span>
                </div>

                {primaryOrder.change_pending && (
                  <div className="rounded-2xl bg-orange-50 border-2 border-shalom-orange p-3.5 space-y-2">
                    <div className="flex items-center gap-2 text-shalom-orange font-extrabold text-sm">
                      <AlertTriangle className="w-5 h-5" />
                      <span>CAMBIO SOLICITADO:</span>
                    </div>
                    <p className="text-base font-bold text-slate-900">
                      {primaryOrder.change_summary}
                    </p>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleConfirmChange(primaryOrder.id)}
                      className="h-11 px-4 rounded-xl bg-shalom-orange text-white font-bold text-sm"
                    >
                      Confirmar cambio leído
                    </button>
                  </div>
                )}

                {primaryOrder.has_out_of_stock_alert && (
                  <div className="rounded-2xl bg-red-50 border-2 border-red-400 p-3 flex items-center gap-2 text-red-800 font-extrabold text-sm">
                    <AlertTriangle className="w-5 h-5 shrink-0" />
                    <span>ALERTA: Este pedido incluye un ingrediente agotado.</span>
                  </div>
                )}

                {/* Platillos SIN precios, chips compactos en fila */}
                <div className="divide-y divide-slate-200 border-t border-slate-200">
                  {primaryOrder.items.map((item) => (
                    <div key={item.id} className="py-4 space-y-2.5">
                      <p className="text-xl sm:text-2xl font-black text-shalom-obsidian leading-tight uppercase break-words">
                        {item.quantity} {item.item_name}
                        {item.size_name && item.size_name !== 'Único' ? ` · ${item.size_name}` : ''}
                      </p>

                      {(item.modifiers.length > 0 ||
                        item.presentations.length > 0 ||
                        item.notes) && (
                        <div className="flex flex-wrap gap-2">
                          {item.presentations.map((pres) => (
                            <span
                              key={`${pres.group_name}-${pres.option_id}`}
                              className="rounded-xl bg-shalom-amber px-3.5 py-1.5 text-sm sm:text-base font-black text-shalom-obsidian uppercase tracking-wide"
                            >
                              {pres.label}
                            </span>
                          ))}
                          {item.modifiers.map((mod) => (
                            <span
                              key={mod.id}
                              className="rounded-xl bg-shalom-amber px-3.5 py-1.5 text-sm sm:text-base font-black text-shalom-obsidian uppercase tracking-wide"
                            >
                              {mod.name}
                            </span>
                          ))}
                          {item.notes && (
                            <span className="rounded-xl bg-orange-100 border border-orange-300 px-3.5 py-1.5 text-sm sm:text-base font-extrabold text-orange-950">
                              NOTA: {item.notes}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {primaryOrder.notes && (
                  <div className="rounded-xl bg-orange-100 border border-orange-300 px-3.5 py-2 text-base font-extrabold text-orange-950">
                    NOTA DEL PEDIDO: {primaryOrder.notes}
                  </div>
                )}

                {myActiveOrder ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleMarkReady(myActiveOrder.id)}
                    className="w-full h-16 rounded-2xl bg-shalom-lime hover:brightness-95 text-shalom-dark text-xl font-black flex items-center justify-center gap-2 shadow-sm active:scale-[0.98] transition"
                  >
                    <CheckCircle2 className="w-6 h-6" />
                    <span>{busy ? 'Actualizando...' : 'Marcar como listo'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy || !session.user.on_shift}
                    onClick={() => void handleAcceptNext()}
                    className="w-full h-16 rounded-2xl bg-shalom-obsidian hover:bg-shalom-deep disabled:bg-slate-300 text-white text-xl font-black shadow-sm active:scale-[0.98] transition"
                  >
                    {busy ? 'Aceptando...' : 'Aceptar y preparar'}
                  </button>
                )}
              </div>
            ) : (
              <div className="bg-white rounded-3xl border border-slate-200 p-12 text-center space-y-2 shadow-sm">
                <p className="text-2xl font-extrabold text-shalom-obsidian">Sin pedidos en cola</p>
                <p className="text-sm text-slate-500">
                  Las nuevas comandas aparecerán aquí automáticamente en orden de llegada.
                </p>
              </div>
            )}
          </div>

          {(remainingQueue.length > 0 || otherCookActive.length > 0) && (
            <aside className="lg:col-span-4 space-y-3">
              {remainingQueue.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 px-1">
                    En cola ({remainingQueue.length})
                  </h3>
                  {remainingQueue.map((o) => (
                    <div
                      key={o.id}
                      className={`bg-white rounded-2xl border px-4 py-3 space-y-1.5 text-sm font-bold text-shalom-obsidian shadow-sm ${
                        o.change_pending ? 'border-2 border-shalom-orange bg-orange-50/40' : 'border-slate-200'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="min-w-0 break-words">
                          {formatFolio(o.folio)} · {serviceLabel(o.service_type, o.table_number)} ·{' '}
                          {o.customer_name}
                        </span>
                        <span className="text-slate-500 text-xs shrink-0">
                          {formatTime(o.created_at)}
                        </span>
                      </div>
                      {o.change_pending && (
                        <div className="rounded-xl bg-orange-100 border border-shalom-orange px-2.5 py-1.5 text-xs font-extrabold text-orange-950 flex items-start gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 text-shalom-orange shrink-0 mt-0.5" />
                          <span>CAMBIO: {o.change_summary}</span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {otherCookActive.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-amber-800 px-1">
                    Otro cocinero
                  </h3>
                  {otherCookActive.map((o) => (
                    <div
                      key={o.id}
                      className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-2.5 text-xs font-bold text-amber-900 flex items-center justify-between gap-2"
                    >
                      <span>
                        {formatFolio(o.folio)} · {o.customer_name}
                      </span>
                      <span className="shrink-0">
                        {serviceLabel(o.service_type, o.table_number)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </aside>
          )}
        </div>
      </main>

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
    </div>
  );
}
