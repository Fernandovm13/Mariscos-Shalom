import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bluetooth, Printer, X } from 'lucide-react';
import {
  disconnectBluetoothPrinter,
  getConnectedPrinterName,
  isWebBluetoothSupported,
  printEscPosTicket,
} from '../lib/escpos';
import { useBackHandler } from '../lib/backGuard';
import {
  formatCurrency,
  formatFolio,
  formatShortDate,
  formatTime,
  paymentMethodLabel,
  serviceLabel,
} from '../lib/format';
import type { OrderFull } from '../types/domain';

interface TicketPrintModalProps {
  order: OrderFull;
  allOrders: OrderFull[];
  locationName: string;
  staffName: string;
  allowKitchenMode: boolean;
  initialMode?: 'cliente' | 'cocina';
  autoHintKitchen?: boolean;
  onClose: () => void;
}

export function TicketPrintModal({
  order,
  allOrders,
  locationName,
  staffName,
  allowKitchenMode,
  initialMode = 'cliente',
  autoHintKitchen = false,
  onClose,
}: TicketPrintModalProps) {
  const [mode, setMode] = useState<'cliente' | 'cocina'>(
    allowKitchenMode ? initialMode : 'cliente',
  );
  const sameAccountOrders = useMemo(
    () =>
      allOrders
        .filter((o) => o.account_id === order.account_id && o.prep_status !== 'cancelado')
        .sort((a, b) => a.folio - b.folio),
    [allOrders, order.account_id],
  );
  const [wholeAccount, setWholeAccount] = useState(sameAccountOrders.length > 1);
  const [thermalBw, setThermalBw] = useState(true);
  const [printingBt, setPrintingBt] = useState(false);
  const [btStatus, setBtStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [connectedName, setConnectedName] = useState<string | null>(() => getConnectedPrinterName());
  const btSupported = isWebBluetoothSupported();

  useBackHandler(() => {
    onClose();
    return true;
  }, true);

  const targetOrders =
    mode === 'cliente' && wholeAccount && sameAccountOrders.length > 1
      ? sameAccountOrders
      : [order];

  const allItems = useMemo(
    () => targetOrders.flatMap((o) => o.items),
    [targetOrders],
  );
  const totalAmount = useMemo(
    () => targetOrders.reduce((s, o) => s + o.total_amount, 0),
    [targetOrders],
  );
  const allPaid = targetOrders.every((o) => o.payment_status === 'pagado');
  const mainPayment = order.payment || targetOrders.find((o) => o.payment)?.payment;
  const foliosText = targetOrders.map((o) => formatFolio(o.folio)).join(', ');

  function handlePrint() {
    window.print();
  }

  async function handlePrintBluetooth() {
    setPrintingBt(true);
    setBtStatus(null);
    try {
      await printEscPosTicket({
        mode,
        order,
        targetOrders,
        locationName,
        staffName,
        includeLogo: thermalBw,
      });
      setConnectedName(getConnectedPrinterName());
      setBtStatus({
        type: 'ok',
        text: mode === 'cocina' ? 'Comanda enviada a la impresora.' : 'Ticket enviado a la impresora.',
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'No se pudo imprimir por Bluetooth.';
      // Cancelación manual del selector de dispositivos
      if (msg.toLowerCase().includes('cancelled') || msg.toLowerCase().includes('canceled')) {
        setBtStatus(null);
      } else {
        setBtStatus({ type: 'err', text: msg });
      }
    } finally {
      setPrintingBt(false);
    }
  }

  const receiptContent = (
    <div className="thermal-receipt-paper px-4 py-3 text-[11px] leading-[1.35]">
              {mode === 'cocina' ? (
                <>
                  <div className="text-center border-2 border-black py-1.5 mb-2">
                    <p className="text-[10px] font-black uppercase tracking-wider">
                      COMANDA COCINA
                    </p>
                    <p className="text-[22px] font-black leading-none mt-0.5">
                      {formatFolio(order.folio)}
                    </p>
                  </div>

                  <div className="text-[11px] font-bold space-y-0.5 mb-2">
                    <div className="flex justify-between gap-2">
                      <span>
                        {serviceLabel(order.service_type, order.table_number).toUpperCase()}
                      </span>
                      <span>{formatTime(order.created_at)}</span>
                    </div>
                    <div>CLIENTE: {order.customer_name}</div>
                    <div>SUC: {locationName}</div>
                  </div>

                  <div className="border-t-2 border-neutral-900 my-2" />

                  <div className="space-y-2.5">
                    {order.items.map((item, idx) => (
                      <div key={item.id}>
                        {idx > 0 && (
                          <div className="border-t border-dashed border-neutral-700 mb-2" />
                        )}
                        <p className="text-[13px] font-black uppercase leading-tight">
                          {item.quantity}x {item.item_name_snapshot}
                          {item.size_name_snapshot && item.size_name_snapshot !== 'Único'
                            ? ` (${item.size_name_snapshot})`
                            : ''}
                        </p>
                        {(item.presentations_snapshot.length > 0 ||
                          item.modifiers_snapshot.length > 0 ||
                          item.notes) && (
                          <div className="mt-1 space-y-1 font-bold uppercase text-[10px]">
                            {item.presentations_snapshot.map((p) => (
                              <div
                                key={`${p.group_name}-${p.option_id}`}
                                className="bg-black text-white px-1.5 py-0.5"
                              >
                                {p.label}
                              </div>
                            ))}
                            {item.modifiers_snapshot.map((m) => (
                              <div
                                key={m.id}
                                className="border-2 border-black px-1.5 py-0.5"
                              >
                                {m.name}
                              </div>
                            ))}
                            {item.notes && (
                              <div className="border-2 border-black px-1.5 py-0.5">
                                NOTA: {item.notes}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  {order.notes && (
                    <div className="mt-2 border-2 border-black px-1.5 py-1 text-[10px] font-black uppercase">
                      NOTA: {order.notes}
                    </div>
                  )}

                  <div className="border-t-2 border-neutral-900 my-2.5" />
                  <p className="text-center text-[9.5px] font-bold uppercase">
                    ** SIN PRECIOS — SOLO PREPARACIÓN **
                  </p>
                </>
              ) : (
                <>
                  <div className="flex flex-col items-center text-center mb-2">
                    <img
                      src="/logo-shalom.jpg"
                      alt="Mariscos Shalom"
                      className={`w-20 h-20 object-cover rounded-lg mb-1 ${
                        thermalBw ? 'thermal-logo-bw' : ''
                      }`}
                    />
                    <p className="font-black text-[12px] tracking-wide uppercase">
                      AGUACHILES Y MARISCOS
                    </p>
                    <p className="font-black text-[16px] tracking-widest leading-tight">
                      SHALOM
                    </p>
                    <p className="text-[9px] uppercase tracking-wider mt-0.5">
                      &ldquo;Sabor del mar, en cada bocado&rdquo;
                    </p>
                  </div>

                  <div className="border-t border-dashed border-neutral-800 my-2" />

                  <div className="space-y-0.5 text-[10.5px]">
                    <div className="flex justify-between gap-2">
                      <span>
                        <strong>{targetOrders.length > 1 ? 'FOLIOS' : 'FOLIO'}:</strong>{' '}
                        {foliosText}
                      </span>
                      <span>{formatShortDate(order.created_at)}</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span>
                        <strong>SUC:</strong> {locationName}
                      </span>
                      <span>{formatTime(order.created_at)}</span>
                    </div>
                    <div>
                      <strong>CLIENTE:</strong> {order.customer_name}
                    </div>
                    <div>
                      <strong>SERVICIO:</strong>{' '}
                      {serviceLabel(order.service_type, order.table_number).toUpperCase()}
                    </div>
                    <div>
                      <strong>ATIENDE:</strong> {staffName}
                    </div>
                  </div>

                  <div className="border-t border-dashed border-neutral-800 my-2" />

                  <div className="flex justify-between text-[9.5px] font-bold uppercase mb-1">
                    <span>CANT / PRODUCTO</span>
                    <span>IMPORTE</span>
                  </div>

                  <div className="space-y-1.5 text-[10.5px]">
                    {allItems.map((item) => (
                      <div key={item.id}>
                        <div className="flex justify-between font-bold gap-2">
                          <span>
                            {item.quantity}x {item.item_name_snapshot}
                            {item.size_name_snapshot && item.size_name_snapshot !== 'Único'
                              ? ` (${item.size_name_snapshot})`
                              : ''}
                          </span>
                          <span>{formatCurrency(item.line_total)}</span>
                        </div>
                        {(item.presentations_snapshot.length > 0 ||
                          item.modifiers_snapshot.length > 0 ||
                          item.notes) && (
                          <div className="text-[9.5px] pl-2 leading-tight">
                            {item.presentations_snapshot.map((p) => (
                              <div key={`${p.group_name}-${p.option_id}`}>- {p.label}</div>
                            ))}
                            {item.modifiers_snapshot.map((m) => (
                              <div key={m.id}>- {m.name}</div>
                            ))}
                            {item.notes && <div>- Nota: {item.notes}</div>}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="border-t-2 border-neutral-900 my-2" />

                  <div className="flex justify-between text-[14px] font-black">
                    <span>TOTAL</span>
                    <span>{formatCurrency(totalAmount)}</span>
                  </div>

                  <div className="text-[10.5px] space-y-0.5 pt-1">
                    {allPaid && mainPayment ? (
                      <>
                        <div className="flex justify-between">
                          <span>MÉTODO:</span>
                          <strong>{paymentMethodLabel(mainPayment.method).toUpperCase()}</strong>
                        </div>
                        {mainPayment.method === 'efectivo' &&
                          mainPayment.cash_received !== null && (
                            <>
                              <div className="flex justify-between">
                                <span>RECIBE:</span>
                                <span>{formatCurrency(mainPayment.cash_received)}</span>
                              </div>
                              <div className="flex justify-between font-bold">
                                <span>CAMBIO:</span>
                                <span>{formatCurrency(mainPayment.change_given || 0)}</span>
                              </div>
                            </>
                          )}
                        <div className="flex justify-between">
                          <span>ESTADO:</span>
                          <strong>
                            {mainPayment.method === 'transferencia'
                              ? 'PAGADO (VERIFICADO)'
                              : 'PAGADO'}
                          </strong>
                        </div>
                      </>
                    ) : (
                      <div className="flex justify-between font-bold">
                        <span>ESTADO:</span>
                        <span>PENDIENTE DE PAGO</span>
                      </div>
                    )}
                  </div>

                  <div className="border-t border-dashed border-neutral-800 my-2" />

                  <div className="text-center text-[9.5px] space-y-0.5">
                    <p className="font-bold text-[10.5px]">¡GRACIAS POR SU PREFERENCIA!</p>
                    <p>Vuelva pronto</p>
                    <p className="pt-1 text-[9px] text-neutral-600">
                      Comprobante interno no fiscal
                    </p>
                  </div>
                </>
              )}
            </div>
  );

  return (
    <>
      <div className="fixed inset-0 z-[60] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4">
        <div className="bg-slate-200 w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[92dvh] flex flex-col">
          {/* Header */}
          <div className="shrink-0 bg-shalom-obsidian text-white px-5 py-3.5 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-extrabold">
                {mode === 'cocina' ? 'Comanda de cocina · 58 mm' : 'Ticket de cliente · 58 mm'}
              </h3>
              <p className="text-[11px] text-shalom-cyan">
                {locationName} · Lista para impresora Bluetooth
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Aviso automático tras enviar pedido en 5ta Poniente */}
          {autoHintKitchen && mode === 'cocina' && (
            <div className="shrink-0 bg-shalom-lime-soft border-b border-shalom-lime/60 px-4 py-2 text-xs font-extrabold text-emerald-950 text-center">
              Pedido enviado. Toca <strong>Imprimir comanda</strong> para entregarla en cocina.
            </div>
          )}

          {/* Selector Comanda Cocina / Ticket Cliente (solo 5ta Poniente) */}
          {allowKitchenMode && (
            <div className="shrink-0 px-4 py-2 bg-shalom-surface border-b border-slate-200 grid grid-cols-2 gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => setMode('cocina')}
                className={`h-9 rounded-xl font-extrabold border transition ${
                  mode === 'cocina'
                    ? 'bg-shalom-obsidian text-white border-shalom-obsidian'
                    : 'bg-white border-slate-300 text-slate-600'
                }`}
              >
                Comanda Cocina
              </button>
              <button
                type="button"
                onClick={() => setMode('cliente')}
                className={`h-9 rounded-xl font-extrabold border transition ${
                  mode === 'cliente'
                    ? 'bg-shalom-obsidian text-white border-shalom-obsidian'
                    : 'bg-white border-slate-300 text-slate-600'
                }`}
              >
                Ticket Cliente
              </button>
            </div>
          )}

          {/* Controles del Ticket Cliente */}
          {mode === 'cliente' && (
            <div className="shrink-0 px-4 py-2 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              {sameAccountOrders.length > 1 ? (
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => setWholeAccount(false)}
                    className={`px-2.5 py-1 rounded-lg font-bold border ${
                      !wholeAccount
                        ? 'bg-shalom-obsidian text-white border-shalom-obsidian'
                        : 'border-slate-300 text-slate-600'
                    }`}
                  >
                    Solo {formatFolio(order.folio)}
                  </button>
                  <button
                    type="button"
                    onClick={() => setWholeAccount(true)}
                    className={`px-2.5 py-1 rounded-lg font-bold border ${
                      wholeAccount
                        ? 'bg-shalom-obsidian text-white border-shalom-obsidian'
                        : 'border-slate-300 text-slate-600'
                    }`}
                  >
                    Cuenta ({sameAccountOrders.length})
                  </button>
                </div>
              ) : (
                <span className="font-semibold text-slate-500">Ancho útil: 48 mm</span>
              )}
              <label className="flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={thermalBw}
                  onChange={(e) => setThermalBw(e.target.checked)}
                  className="accent-shalom-obsidian"
                />
                Blanco y negro real
              </label>
            </div>
          )}

          {/* Vista previa del papel térmico */}
          <div className="p-4 overflow-y-auto flex-1 flex flex-col items-center">
            <div className="w-[276px]">
              <div className="thermal-edge-top" />
              {receiptContent}
              <div className="thermal-edge-bottom" />
            </div>
          </div>

          {/* Footer */}
          <div className="shrink-0 p-4 bg-white border-t border-slate-200 safe-pb space-y-2">
            {btStatus && (
              <div
                className={`rounded-xl px-3 py-2 text-xs font-bold text-center border ${
                  btStatus.type === 'ok'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-red-50 border-red-200 text-red-700'
                }`}
              >
                {btStatus.text}
              </div>
            )}

            {connectedName && btSupported && (
              <div className="flex items-center justify-between text-[11px] text-slate-600 px-1">
                <span>
                  Bluetooth: <strong className="text-shalom-obsidian">{connectedName}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    disconnectBluetoothPrinter();
                    setConnectedName(null);
                    setBtStatus(null);
                  }}
                  className="font-bold text-slate-500 underline"
                >
                  Cambiar
                </button>
              </div>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-11 px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-bold"
              >
                Cerrar
              </button>

              {btSupported ? (
                <>
                  <button
                    type="button"
                    disabled={printingBt}
                    onClick={() => void handlePrintBluetooth()}
                    className="flex-1 h-11 rounded-xl bg-shalom-obsidian hover:bg-shalom-deep disabled:opacity-60 text-white text-sm font-extrabold flex items-center justify-center gap-1.5 active:scale-[0.98] transition"
                  >
                    <Bluetooth className="w-4 h-4 text-shalom-cyan shrink-0" />
                    <span className="truncate">
                      {printingBt
                        ? 'Imprimiendo...'
                        : mode === 'cocina'
                          ? 'Imprimir directa'
                          : 'Imprimir directa'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={handlePrint}
                    className="h-11 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center justify-center gap-1"
                    title="Imprimir con el sistema o guardar PDF"
                  >
                    <Printer className="w-4 h-4" />
                    <span className="hidden sm:inline">Sistema</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={handlePrint}
                  className="flex-1 h-11 rounded-xl bg-shalom-obsidian hover:bg-shalom-deep text-white text-sm font-extrabold flex items-center justify-center gap-2 active:scale-[0.98] transition"
                >
                  <Printer className="w-4 h-4 text-shalom-cyan" />
                  <span>{mode === 'cocina' ? 'Imprimir comanda' : 'Imprimir ticket'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Copia exclusiva para impresión: evita páginas/copias en blanco */}
      {createPortal(
        <div className="thermal-print-portal" aria-hidden="true">
          {receiptContent}
        </div>,
        document.body,
      )}
    </>
  );
}
