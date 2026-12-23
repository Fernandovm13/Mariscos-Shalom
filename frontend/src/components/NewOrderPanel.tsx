import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, Minus, Plus, Send, Trash2, X } from 'lucide-react';
import { createOrderRpc } from '../lib/api';
import { formatCurrency, formatFolio, generateUuid, serviceLabel } from '../lib/format';
import { playAlert } from '../lib/sound';
import type {
  CatalogBundle,
  DraftOrderItem,
  MenuItemFull,
  OpenAccount,
  ServiceType,
} from '../types/domain';

interface NewOrderPanelProps {
  sessionToken: string;
  catalog: CatalogBundle;
  openAccounts: OpenAccount[];
  onOrderCreated: (folio: number) => Promise<void>;
  onCancel?: () => void;
}

export function NewOrderPanel({
  sessionToken,
  catalog,
  openAccounts,
  onOrderCreated,
  onCancel,
}: NewOrderPanelProps) {
  const [serviceType, setServiceType] = useState<ServiceType>('comer_aqui');
  const [accountId, setAccountId] = useState<string>('');
  const [customerName, setCustomerName] = useState('');
  const [tableNumber, setTableNumber] = useState('');
  const [orderNotes, setOrderNotes] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [cart, setCart] = useState<DraftOrderItem[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // UUID idempotente por pedido para evitar duplicados al reintentar o dar doble toque
  const requestIdRef = useRef<string>(generateUuid());

  // Configuración temporal por tarjeta de platillo (como mockup de Mesero)
  const [itemConfig, setItemConfig] = useState<Record<string, {
    sizeId: string;
    modifierIds: string[];
    presentationIds: Record<string, string>;
    notes: string;
    qty: number;
  }>>({});

  const unavailableMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const ing of catalog.ingredients) {
      if (!ing.is_available) map.set(ing.id, ing.name);
    }
    return map;
  }, [catalog.ingredients]);

  function getMissingIngredients(item: MenuItemFull): string[] {
    return item.ingredient_ids
      .map((id) => unavailableMap.get(id))
      .filter((n): n is string => Boolean(n));
  }

  function getCfg(item: MenuItemFull) {
    const existing = itemConfig[item.id];
    if (existing) return existing;
    const defaultSize = item.sizes.find((s) => s.is_active) || item.sizes[0];
    return {
      sizeId: defaultSize?.id || '',
      modifierIds: [],
      presentationIds: {},
      notes: '',
      qty: 1,
    };
  }

  function patchCfg(item: MenuItemFull, patch: Partial<ReturnType<typeof getCfg>>) {
    setItemConfig((prev) => ({
      ...prev,
      [item.id]: { ...getCfg(item), ...patch },
    }));
  }

  function addItemToCart(item: MenuItemFull) {
    setError(null);
    const missing = getMissingIngredients(item);
    if (missing.length > 0 && !item.is_mixed) {
      setError(`${item.name} está agotado (${missing.join(', ')}).`);
      return;
    }

    const cfg = getCfg(item);
    if (!cfg.sizeId) {
      setError(`Selecciona un tamaño para ${item.name}.`);
      return;
    }

    // Validar grupos obligatorios según servicio
    const applicableGroups = item.presentation_groups.filter(
      (g) => g.is_active && (g.applies_to === 'ambos' || g.applies_to === serviceType),
    );
    for (const group of applicableGroups) {
      if (group.is_required && !cfg.presentationIds[group.id]) {
        setError(`Elige "${group.name}" en ${item.name}.`);
        return;
      }
    }

    const newEntry: DraftOrderItem = {
      draft_id: generateUuid(),
      menu_item_id: item.id,
      menu_item_size_id: cfg.sizeId,
      quantity: Math.max(1, cfg.qty),
      modifier_ids: [...cfg.modifierIds],
      presentation_option_ids: { ...cfg.presentationIds },
      notes: cfg.notes.trim(),
    };

    setCart((prev) => [...prev, newEntry]);
    // Resetear qty/notas/mods del item para agilizar siguiente captura
    patchCfg(item, { qty: 1, notes: '', modifierIds: [] });
  }

  function selectAccount(id: string) {
    setAccountId(id);
    if (!id) return;
    const acc = openAccounts.find((a) => a.id === id);
    if (acc) {
      setServiceType(acc.service_type);
      setCustomerName(acc.customer_name);
      setTableNumber(acc.table_number || '');
    }
  }

  const cartSummary = useMemo(() => {
    let total = 0;
    const lines = cart.map((entry) => {
      const item = catalog.items.find((i) => i.id === entry.menu_item_id);
      const size = item?.sizes.find((s) => s.id === entry.menu_item_size_id);
      const unit = Number(size?.price || 0);
      const mods = entry.modifier_ids
        .map((id) => catalog.modifiers.find((m) => m.id === id)?.name)
        .filter((x): x is string => Boolean(x));
      let extra = 0;
      const presLabels: string[] = [];
      for (const [groupId, optionId] of Object.entries(entry.presentation_option_ids)) {
        const grp = item?.presentation_groups.find((g) => g.id === groupId);
        const opt = grp?.options.find((o) => o.id === optionId);
        if (opt) {
          extra += Number(opt.extra_price || 0);
          presLabels.push(opt.label);
        }
      }
      const lineTotal = (unit + extra) * entry.quantity;
      total += lineTotal;
      return {
        entry,
        itemName: item?.name || 'Platillo',
        sizeName: size?.name || '',
        unit,
        lineTotal,
        mods,
        presLabels,
      };
    });
    return { total, lines };
  }, [cart, catalog]);

  async function handleSend() {
    setError(null);
    setSuccessMsg(null);
    if (!customerName.trim()) {
      setError('Escribe el nombre del cliente.');
      return;
    }
    if (serviceType === 'comer_aqui' && !tableNumber.trim()) {
      setError('Ingresa el número de mesa para comer aquí.');
      return;
    }
    if (cart.length === 0) {
      setError('Agrega al menos un platillo al pedido.');
      return;
    }

    setSending(true);
    try {
      const res = await createOrderRpc({
        sessionToken,
        clientRequestId: requestIdRef.current,
        customerName: customerName.trim(),
        tableNumber: serviceType === 'comer_aqui' ? tableNumber.trim() : '',
        serviceType,
        accountId: accountId || null,
        notes: orderNotes.trim(),
        items: cart.map((entry) => ({
          menu_item_id: entry.menu_item_id,
          menu_item_size_id: entry.menu_item_size_id,
          quantity: entry.quantity,
          modifier_ids: entry.modifier_ids,
          presentation_option_ids: Object.values(entry.presentation_option_ids),
          notes: entry.notes,
        })),
      });

      playAlert('new_order');
      setSuccessMsg(`Comanda ${formatFolio(res.folio)} enviada a cocina.`);
      setCart([]);
      setCustomerName('');
      setTableNumber('');
      setOrderNotes('');
      setAccountId('');
      requestIdRef.current = generateUuid();
      await onOrderCreated(res.folio);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo enviar el pedido.');
      playAlert('warning');
    } finally {
      setSending(false);
    }
  }

  const visibleItems = catalog.items.filter(
    (item) => item.is_active && (selectedCategory === 'all' || item.category_id === selectedCategory),
  );

  const openTableAccounts = openAccounts.filter((a) => a.service_type === 'comer_aqui');

  return (
    <div className="flex flex-col flex-1 min-h-0 h-full">
      <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-4 pb-8">
        {onCancel && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={onCancel}
              className="h-9 px-3 rounded-xl bg-slate-200 text-slate-700 text-xs font-bold flex items-center gap-1"
            >
              <X className="w-4 h-4" />
              Cerrar
            </button>
          </div>
        )}

        {/* Tarjeta Cliente / Mesa / Servicio (mockup 2) */}
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
          {openTableAccounts.length > 0 && (
            <div>
              <label className="block text-xs font-semibold text-slate-500 mb-1">
                ¿Agregar a una mesa abierta? (opcional)
              </label>
              <select
                value={accountId}
                onChange={(e) => selectAccount(e.target.value)}
                className="w-full h-11 rounded-xl border border-slate-300 px-3 text-sm bg-shalom-surface font-medium"
              >
                <option value="">Nueva cuenta / pedido nuevo</option>
                {openTableAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {serviceLabel(acc.service_type, acc.table_number)} · {acc.customer_name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <input
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              disabled={Boolean(accountId)}
              placeholder="Nombre del cliente"
              className="sm:col-span-2 h-12 rounded-xl border border-slate-300 px-3.5 text-base font-semibold bg-white disabled:bg-slate-100"
            />
            {serviceType === 'comer_aqui' && (
              <input
                value={tableNumber}
                onChange={(e) => setTableNumber(e.target.value)}
                disabled={Boolean(accountId)}
                placeholder="No. de mesa"
                className="h-12 rounded-xl border-2 border-shalom-cyan/60 px-3.5 text-base font-bold text-shalom-obsidian bg-sky-50/40 disabled:bg-slate-100"
              />
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={Boolean(accountId)}
              onClick={() => setServiceType('comer_aqui')}
              className={`h-12 rounded-xl font-bold text-sm transition border ${
                serviceType === 'comer_aqui'
                  ? 'bg-shalom-obsidian text-white border-shalom-obsidian shadow-sm'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              Comer aquí
            </button>
            <button
              type="button"
              disabled={Boolean(accountId)}
              onClick={() => setServiceType('para_llevar')}
              className={`h-12 rounded-xl font-bold text-sm transition border ${
                serviceType === 'para_llevar'
                  ? 'bg-shalom-obsidian text-white border-shalom-obsidian shadow-sm'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              Para llevar
            </button>
          </div>
        </div>

        {/* Alertas */}
        {error && (
          <div className="rounded-2xl bg-red-50 border border-red-300 text-red-800 text-sm px-4 py-3 font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {successMsg && (
          <div className="rounded-2xl bg-shalom-lime-soft border border-shalom-lime/60 text-emerald-950 text-sm px-4 py-3 font-bold">
            {successMsg}
          </div>
        )}

        {/* Resumen rápido del carrito */}
        {cartSummary.lines.length > 0 && (
          <div className="bg-sky-50 rounded-2xl border border-shalom-cyan/40 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-shalom-obsidian">
                Comanda actual ({cartSummary.lines.reduce((s, l) => s + l.entry.quantity, 0)})
              </h3>
              <button
                type="button"
                onClick={() => setCart([])}
                className="text-xs font-semibold text-red-600 hover:underline"
              >
                Vaciar
              </button>
            </div>
            <div className="divide-y divide-sky-200/70">
              {cartSummary.lines.map((line) => (
                <div key={line.entry.draft_id} className="py-2 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold text-sm text-shalom-obsidian">
                      {line.entry.quantity} × {line.itemName}{' '}
                      <span className="font-normal text-slate-600">({line.sizeName})</span>
                    </p>
                    {(line.presLabels.length > 0 || line.mods.length > 0) && (
                      <p className="text-xs text-slate-600">
                        {[...line.presLabels, ...line.mods].join(' · ')}
                      </p>
                    )}
                    {line.entry.notes && (
                      <p className="text-xs text-shalom-orange font-medium">Nota: {line.entry.notes}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-sm font-bold text-shalom-obsidian">
                      {formatCurrency(line.lineTotal)}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setCart((prev) => prev.filter((e) => e.draft_id !== line.entry.draft_id))
                      }
                      className="w-8 h-8 rounded-lg bg-white border border-slate-200 text-red-600 flex items-center justify-center"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <input
              value={orderNotes}
              onChange={(e) => setOrderNotes(e.target.value)}
              placeholder="Nota general del pedido (opcional)"
              className="w-full h-10 rounded-xl border border-sky-200 bg-white px-3 text-sm"
            />
          </div>
        )}

        {/* Filtro de categorías (wrap para ver todas en cualquier pantalla) */}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSelectedCategory('all')}
            className={`h-10 px-3.5 rounded-xl text-xs sm:text-sm font-bold border transition ${
              selectedCategory === 'all'
                ? 'bg-shalom-obsidian text-white border-shalom-obsidian'
                : 'bg-white text-slate-700 border-slate-200'
            }`}
          >
            Todo
          </button>
          {catalog.categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setSelectedCategory(cat.id)}
              className={`h-10 px-3.5 rounded-xl text-xs sm:text-sm font-bold border transition ${
                selectedCategory === cat.id
                  ? 'bg-shalom-obsidian text-white border-shalom-obsidian'
                  : 'bg-white text-slate-700 border-slate-200'
              }`}
            >
              {cat.name}
            </button>
          ))}
        </div>

        {/* Tarjetas de platillos (1 col móvil, 2 col tablet/laptop, 3 col TV/escritorio grande) */}
        <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-3 sm:gap-4 items-start">
          {visibleItems.map((item) => {
            const missing = getMissingIngredients(item);
            const hardBlocked = missing.length > 0 && !item.is_mixed;
            const mixedWarning = missing.length > 0 && item.is_mixed;

            if (hardBlocked) {
              return (
                <div
                  key={item.id}
                  className="bg-slate-50 rounded-2xl border border-slate-200 p-4 flex items-center justify-between opacity-75"
                >
                  <div>
                    <p className="font-semibold text-slate-400">{item.name}</p>
                    <p className="text-xs text-slate-400">Sin {missing.join(', ')}</p>
                  </div>
                  <span className="text-sm font-bold text-red-700">Agotado</span>
                </div>
              );
            }

            const cfg = getCfg(item);
            const activeSize = item.sizes.find((s) => s.id === cfg.sizeId);
            const applicableGroups = item.presentation_groups.filter(
              (g) => g.is_active && (g.applies_to === 'ambos' || g.applies_to === serviceType),
            );
            const categoryName =
              catalog.categories.find((c) => c.id === item.category_id)?.name.toLowerCase() || '';
            const isBeverage = categoryName.includes('bebida');

            return (
              <div
                key={item.id}
                className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h4 className="text-base font-extrabold text-shalom-obsidian break-words">
                      {item.name}
                    </h4>
                    {mixedWarning && (
                      <p className="mt-1 inline-flex items-center gap-1 text-xs font-bold text-shalom-orange bg-orange-50 border border-orange-200 px-2 py-0.5 rounded-full">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Mixto: sin {missing.join(', ')} (ofrecer cambio)
                      </p>
                    )}
                  </div>
                  <span className="text-base font-extrabold text-shalom-obsidian">
                    {formatCurrency(activeSize?.price || 0)}
                  </span>
                </div>

                {/* Tamaños */}
                {item.sizes.filter((s) => s.is_active).length > 1 && (
                  <div className="flex flex-wrap gap-2">
                    {item.sizes
                      .filter((s) => s.is_active)
                      .map((size) => (
                        <button
                          key={size.id}
                          type="button"
                          onClick={() => patchCfg(item, { sizeId: size.id })}
                          className={`h-11 px-4 rounded-xl text-sm font-bold border transition ${
                            cfg.sizeId === size.id
                              ? 'bg-shalom-obsidian text-white border-shalom-obsidian'
                              : 'bg-white text-shalom-obsidian border-slate-300'
                          }`}
                        >
                          {size.name}
                          {size.price > 0 ? ` · ${formatCurrency(size.price)}` : ''}
                        </button>
                      ))}
                  </div>
                )}

                {/* Opciones obligatorias (Tostitos, Salsa, Sabor, Modalidad para llevar) */}
                {applicableGroups.map((group) => (
                  <div key={group.id} className="space-y-1.5">
                    <p className="text-xs font-bold text-slate-600 uppercase tracking-wide">
                      {group.name}{' '}
                      {group.is_required && <span className="text-shalom-orange">*</span>}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {group.options.map((opt) => {
                        const selected = cfg.presentationIds[group.id] === opt.id;
                        if (!opt.is_active) {
                          return (
                            <span
                              key={opt.id}
                              className="h-10 px-3.5 rounded-xl text-xs font-bold border border-red-200 bg-red-50 text-red-600 flex items-center gap-1 line-through opacity-80"
                            >
                              {opt.label} · Agotada
                            </span>
                          );
                        }
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() =>
                              patchCfg(item, {
                                presentationIds: {
                                  ...cfg.presentationIds,
                                  [group.id]: opt.id,
                                },
                              })
                            }
                            className={`h-10 px-3.5 rounded-xl text-sm font-bold border transition ${
                              selected
                                ? 'bg-shalom-cyan text-white border-shalom-cyan-dark'
                                : 'bg-sky-50/50 text-shalom-obsidian border-sky-200'
                            }`}
                          >
                            {opt.label}
                            {opt.extra_price > 0 ? ` +${formatCurrency(opt.extra_price)}` : ''}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}

                {/* Modificadores rápidos (no aplican a bebidas) */}
                {!isBeverage && (
                  <div className="flex flex-wrap gap-2">
                    {catalog.modifiers
                      .filter((m) => m.is_active)
                      .map((mod) => {
                        const active = cfg.modifierIds.includes(mod.id);
                        return (
                          <button
                            key={mod.id}
                            type="button"
                            onClick={() =>
                              patchCfg(item, {
                                modifierIds: active
                                  ? cfg.modifierIds.filter((id) => id !== mod.id)
                                  : [...cfg.modifierIds, mod.id],
                              })
                            }
                            className={`h-10 px-3 rounded-xl text-xs font-bold border transition ${
                              active
                                ? 'bg-shalom-amber text-shalom-obsidian border-amber-400'
                                : 'bg-white text-slate-700 border-slate-300'
                            }`}
                          >
                            {mod.name}
                          </button>
                        );
                      })}
                  </div>
                )}

                {/* Nota rápida + cantidad + Agregar */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => patchCfg(item, { qty: Math.max(1, cfg.qty - 1) })}
                      className="w-11 h-11 rounded-xl border border-slate-300 bg-white flex items-center justify-center text-shalom-obsidian active:scale-95"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <span className="w-7 text-center text-lg font-extrabold">{cfg.qty}</span>
                    <button
                      type="button"
                      onClick={() => patchCfg(item, { qty: cfg.qty + 1 })}
                      className="w-11 h-11 rounded-xl border border-slate-300 bg-white flex items-center justify-center text-shalom-obsidian active:scale-95"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>

                  <input
                    value={cfg.notes}
                    onChange={(e) => patchCfg(item, { notes: e.target.value })}
                    placeholder="Nota (opcional)"
                    className="flex-1 min-w-[120px] h-11 rounded-xl border border-slate-300 px-3 text-sm"
                  />

                  <button
                    type="button"
                    onClick={() => addItemToCart(item)}
                    className="h-11 px-4 rounded-xl bg-shalom-obsidian hover:bg-shalom-deep text-white text-sm font-bold active:scale-95 transition"
                  >
                    + Agregar
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Footer fijo (mockup 2) con safe-area para iOS */}
      <div className="sticky bottom-0 shrink-0 bg-white border-t border-slate-200 px-3 sm:px-4 pt-3 safe-pb shadow-[0_-4px_16px_rgba(0,0,0,0.06)] space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium text-slate-600">Total</span>
          <span className="text-2xl font-extrabold text-shalom-obsidian">
            {formatCurrency(cartSummary.total)}
          </span>
        </div>
        <button
          type="button"
          disabled={sending || cartSummary.lines.length === 0}
          onClick={() => void handleSend()}
          className="w-full h-14 rounded-2xl bg-shalom-obsidian hover:bg-shalom-deep disabled:bg-slate-300 text-white text-lg font-extrabold flex items-center justify-center gap-2 active:scale-[0.98] transition"
        >
          <Send className="w-5 h-5 text-shalom-cyan" />
          <span>{sending ? 'Enviando...' : 'Enviar a cocina'}</span>
        </button>
      </div>
    </div>
  );
}
