import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  Minus,
  Plus,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { createOrderRpc } from '../lib/api';
import { useBackHandler } from '../lib/backGuard';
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
  locationId?: string | null;
  defaultServiceType?: ServiceType;
  onOrderCreated: (folio: number, orderId?: string) => Promise<void>;
  onCancel?: () => void;
}

type Step = 1 | 2 | 3;

export function NewOrderPanel({
  sessionToken,
  catalog,
  openAccounts,
  locationId,
  defaultServiceType = 'comer_aqui',
  onOrderCreated,
  onCancel,
}: NewOrderPanelProps) {
  const [step, setStep] = useState<Step>(1);
  const [serviceType, setServiceType] = useState<ServiceType>(defaultServiceType);
  const [accountId, setAccountId] = useState<string>('');
  const [customerName, setCustomerName] = useState('');
  const [tableNumber, setTableNumber] = useState('');
  const [orderNotes, setOrderNotes] = useState('');

  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [cart, setCart] = useState<DraftOrderItem[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Modal de personalización del platillo seleccionado
  const [modalItem, setModalItem] = useState<MenuItemFull | null>(null);
  const [modalSizeId, setModalSizeId] = useState('');
  const [modalQty, setModalQty] = useState(1);
  const [modalModifiers, setModalModifiers] = useState<string[]>([]);
  const [modalPresentations, setModalPresentations] = useState<Record<string, string>>({});
  const [modalNotes, setModalNotes] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);

  useBackHandler(() => {
    if (confirmCancelOpen) {
      setConfirmCancelOpen(false);
      return true;
    }
    if (modalItem) {
      setModalItem(null);
      return true;
    }
    if (step > 1) {
      setStep((prev) => (prev === 3 ? 2 : 1));
      return true;
    }
    if (cart.length > 0) {
      setConfirmCancelOpen(true);
      return true;
    }
    if (onCancel) {
      onCancel();
      return true;
    }
    return false;
  }, true);

  // UUID idempotente por pedido para evitar duplicados al reintentar o dar doble toque
  const requestIdRef = useRef<string>(generateUuid());
  const toastTimerRef = useRef<number | null>(null);

  function showToast(text: string) {
    setToast(text);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 1800);
  }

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

  function isBeverageItem(item: MenuItemFull): boolean {
    const categoryName =
      catalog.categories.find((c) => c.id === item.category_id)?.name.toLowerCase() || '';
    return categoryName.includes('bebida');
  }

  function getApplicableGroups(item: MenuItemFull) {
    return item.presentation_groups.filter(
      (g) => g.is_active && (g.applies_to === 'ambos' || g.applies_to === serviceType),
    );
  }

  function selectAccount(id: string) {
    setAccountId(id);
    setError(null);
    if (!id) return;
    const acc = openAccounts.find((a) => a.id === id);
    if (acc) {
      setServiceType(acc.service_type);
      setCustomerName(acc.customer_name);
      setTableNumber(acc.table_number || '');
    }
  }

  function validateStep1(): boolean {
    if (!customerName.trim()) {
      setError('Escribe el nombre del cliente para continuar.');
      return false;
    }
    if (serviceType === 'comer_aqui' && !tableNumber.trim()) {
      setError('Ingresa el número de mesa para comer aquí.');
      return false;
    }
    setError(null);
    return true;
  }

  function goToStep(next: Step) {
    setSuccessMsg(null);
    if (next >= 2 && !validateStep1()) return;
    setError(null);
    setStep(next);
  }

  function handleTapDish(item: MenuItemFull) {
    setError(null);
    const missing = getMissingIngredients(item);
    if (missing.length > 0 && !item.is_mixed) {
      setError(`${item.name} está agotado (${missing.join(', ')}).`);
      return;
    }

    const activeSizes = item.sizes.filter((s) => s.is_active);
    const defaultSize = activeSizes[0] || item.sizes[0];
    if (!defaultSize) {
      setError(`${item.name} no tiene tamaño configurado.`);
      return;
    }

    const applicableGroups = getApplicableGroups(item);
    const isBeverage = isBeverageItem(item);

    // Si es bebida sin opciones ni varios tamaños, agrega +1 directo
    if (isBeverage && activeSizes.length <= 1 && applicableGroups.length === 0) {
      setCart((prev) => {
        const existingIdx = prev.findIndex(
          (e) =>
            e.menu_item_id === item.id &&
            e.menu_item_size_id === defaultSize.id &&
            e.modifier_ids.length === 0 &&
            Object.keys(e.presentation_option_ids).length === 0 &&
            !e.notes,
        );
        if (existingIdx >= 0) {
          return prev.map((e, idx) =>
            idx === existingIdx ? { ...e, quantity: e.quantity + 1 } : e,
          );
        }
        return [
          ...prev,
          {
            draft_id: generateUuid(),
            menu_item_id: item.id,
            menu_item_size_id: defaultSize.id,
            quantity: 1,
            modifier_ids: [],
            presentation_option_ids: {},
            notes: '',
          },
        ];
      });
      showToast(`+1 ${item.name}`);
      return;
    }

    // Abrir hoja limpia de personalización
    const initialPres: Record<string, string> = {};
    for (const grp of applicableGroups) {
      const firstActive = grp.options.find((o) => o.is_active);
      if (firstActive && grp.is_required) {
        initialPres[grp.id] = firstActive.id;
      }
    }

    setModalItem(item);
    setModalSizeId(defaultSize.id);
    setModalQty(1);
    setModalModifiers([]);
    setModalPresentations(initialPres);
    setModalNotes('');
    setModalError(null);
  }

  function closeModal() {
    setModalItem(null);
    setModalError(null);
  }

  function confirmModalAdd() {
    if (!modalItem) return;
    const applicableGroups = getApplicableGroups(modalItem);
    for (const group of applicableGroups) {
      if (group.is_required && !modalPresentations[group.id]) {
        setModalError(`Elige "${group.name}".`);
        return;
      }
    }

    const newEntry: DraftOrderItem = {
      draft_id: generateUuid(),
      menu_item_id: modalItem.id,
      menu_item_size_id: modalSizeId,
      quantity: Math.max(1, modalQty),
      modifier_ids: [...modalModifiers],
      presentation_option_ids: { ...modalPresentations },
      notes: modalNotes.trim(),
    };

    setCart((prev) => [...prev, newEntry]);
    showToast(`+${newEntry.quantity} ${modalItem.name}`);
    closeModal();
  }

  function updateCartQty(draftId: string, delta: number) {
    setCart((prev) =>
      prev
        .map((e) => (e.draft_id === draftId ? { ...e, quantity: e.quantity + delta } : e))
        .filter((e) => e.quantity > 0),
    );
  }

  const cartSummary = useMemo(() => {
    let total = 0;
    let count = 0;
    const qtyByItem = new Map<string, number>();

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
      count += entry.quantity;
      qtyByItem.set(entry.menu_item_id, (qtyByItem.get(entry.menu_item_id) || 0) + entry.quantity);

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

    return { total, count, lines, qtyByItem };
  }, [cart, catalog]);

  const modalPriceTotal = useMemo(() => {
    if (!modalItem) return 0;
    const size = modalItem.sizes.find((s) => s.id === modalSizeId);
    const unit = Number(size?.price || 0);
    let extra = 0;
    for (const [groupId, optionId] of Object.entries(modalPresentations)) {
      const grp = modalItem.presentation_groups.find((g) => g.id === groupId);
      const opt = grp?.options.find((o) => o.id === optionId);
      if (opt) extra += Number(opt.extra_price || 0);
    }
    return (unit + extra) * modalQty;
  }, [modalItem, modalSizeId, modalPresentations, modalQty]);

  async function handleSend() {
    setError(null);
    setSuccessMsg(null);
    if (!validateStep1()) {
      setStep(1);
      return;
    }
    if (cart.length === 0) {
      setError('Agrega al menos un platillo al pedido.');
      setStep(2);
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
        locationId,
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
      setSelectedCategory('all');
      setSearchQuery('');
      setStep(1);
      requestIdRef.current = generateUuid();
      await onOrderCreated(res.folio, res.order_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo enviar el pedido.');
      playAlert('warning');
    } finally {
      setSending(false);
    }
  }

  const visibleItems = catalog.items.filter((item) => {
    if (!item.is_active) return false;
    if (selectedCategory !== 'all' && item.category_id !== selectedCategory) return false;
    if (searchQuery.trim() && !item.name.toLowerCase().includes(searchQuery.trim().toLowerCase())) {
      return false;
    }
    return true;
  });

  const openTableAccounts = openAccounts.filter((a) => a.service_type === 'comer_aqui');

  return (
    <div className="flex flex-col flex-1 min-h-0 h-full relative">
      {/* Barra de 3 pasos */}
      <div className="shrink-0 bg-white border-b border-slate-200 px-3 sm:px-4 py-2.5">
        <div className="flex items-center gap-2 max-w-4xl mx-auto">
          {(
            [
              [1, '1. Cliente'],
              [2, '2. Platillos'],
              [3, `3. Revisar (${cartSummary.count})`],
            ] as Array<[Step, string]>
          ).map(([s, label]) => (
            <button
              key={s}
              type="button"
              onClick={() => goToStep(s)}
              className={`flex-1 h-10 rounded-xl text-xs sm:text-sm font-extrabold border transition flex items-center justify-center gap-1 ${
                step === s
                  ? 'bg-shalom-obsidian text-white border-shalom-obsidian shadow-sm'
                  : s < step
                    ? 'bg-shalom-lime-soft text-emerald-900 border-shalom-lime/60'
                    : 'bg-shalom-surface text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {s < step && <Check className="w-3.5 h-3.5 shrink-0" />}
              <span className="truncate">{label}</span>
            </button>
          ))}
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="w-10 h-10 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center shrink-0"
              title="Cerrar"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      {/* Toast rápido al agregar */}
      {toast && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-50 bg-shalom-obsidian text-white px-4 py-2 rounded-full text-sm font-bold shadow-xl border border-shalom-cyan/50 pointer-events-none">
          {toast}
        </div>
      )}

      {/* Contenido del paso activo */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        {error && (
          <div className="max-w-4xl mx-auto mb-4 rounded-2xl bg-red-50 border border-red-300 text-red-800 text-sm px-4 py-3 font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {successMsg && (
          <div className="max-w-4xl mx-auto mb-4 rounded-2xl bg-shalom-lime-soft border border-shalom-lime/60 text-emerald-950 text-sm px-4 py-3 font-bold flex items-center gap-2">
            <Check className="w-5 h-5 shrink-0 text-emerald-700" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* PASO 1: ¿Dónde y para quién? */}
        {step === 1 && (
          <div className="max-w-lg mx-auto py-2 sm:py-6 space-y-5">
            <div className="text-center space-y-1">
              <h2 className="text-2xl font-black text-shalom-obsidian">¿Para quién es el pedido?</h2>
              <p className="text-sm text-slate-500">Elige modalidad, nombre del cliente y mesa si aplica.</p>
            </div>

            {openTableAccounts.length > 0 && (
              <div className="bg-sky-50 border border-shalom-cyan/40 rounded-2xl p-4 space-y-1.5">
                <label className="block text-xs font-extrabold uppercase tracking-wide text-shalom-cyan-dark">
                  ¿Agregar a una mesa abierta? (opcional)
                </label>
                <select
                  value={accountId}
                  onChange={(e) => selectAccount(e.target.value)}
                  className="w-full h-12 rounded-xl border border-sky-200 px-3 text-sm bg-white font-semibold"
                >
                  <option value="">Pedido nuevo / cuenta nueva</option>
                  {openTableAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {serviceLabel(acc.service_type, acc.table_number)} · {acc.customer_name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={Boolean(accountId)}
                onClick={() => {
                  setServiceType('comer_aqui');
                  setError(null);
                }}
                className={`h-20 rounded-2xl font-extrabold text-base border-2 transition ${
                  serviceType === 'comer_aqui'
                    ? 'bg-shalom-obsidian text-white border-shalom-obsidian shadow-md'
                    : 'bg-white text-shalom-obsidian border-slate-200 hover:border-shalom-cyan'
                }`}
              >
                Comer aquí
              </button>
              <button
                type="button"
                disabled={Boolean(accountId)}
                onClick={() => {
                  setServiceType('para_llevar');
                  setError(null);
                }}
                className={`h-20 rounded-2xl font-extrabold text-base border-2 transition ${
                  serviceType === 'para_llevar'
                    ? 'bg-shalom-obsidian text-white border-shalom-obsidian shadow-md'
                    : 'bg-white text-shalom-obsidian border-slate-200 hover:border-shalom-cyan'
                }`}
              >
                Para llevar
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wide text-slate-600 mb-1">
                  Nombre del cliente <span className="text-shalom-orange">*</span>
                </label>
                <input
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  disabled={Boolean(accountId)}
                  placeholder="Ej. Juan, Familia López..."
                  className="w-full h-14 rounded-2xl border border-slate-300 px-4 text-base font-bold bg-white disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-shalom-cyan"
                />
              </div>

              {serviceType === 'comer_aqui' && (
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wide text-slate-600 mb-1">
                    Número de mesa <span className="text-shalom-orange">*</span>
                  </label>
                  <input
                    value={tableNumber}
                    onChange={(e) => setTableNumber(e.target.value)}
                    disabled={Boolean(accountId)}
                    placeholder="Ej. 3"
                    className="w-full h-14 rounded-2xl border-2 border-shalom-cyan/60 px-4 text-lg font-extrabold text-shalom-obsidian bg-sky-50/40 disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-shalom-cyan"
                  />
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => goToStep(2)}
              className="w-full h-14 rounded-2xl bg-shalom-obsidian hover:bg-shalom-deep text-white text-lg font-extrabold flex items-center justify-center gap-2 shadow-md active:scale-[0.98] transition"
            >
              <span>Elegir platillos</span>
              <ArrowRight className="w-5 h-5 text-shalom-cyan" />
            </button>
          </div>
        )}

        {/* PASO 2: Catálogo limpio */}
        {step === 2 && (
          <div className="max-w-6xl mx-auto space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <div className="flex items-center gap-2">
                <span className="px-3 py-1 rounded-full bg-shalom-obsidian text-white text-xs font-bold">
                  {serviceLabel(serviceType, serviceType === 'comer_aqui' ? tableNumber : null)}
                </span>
                <span className="font-extrabold text-shalom-obsidian">{customerName}</span>
              </div>
              <div className="relative flex-1 min-w-[180px] max-w-xs">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar platillo..."
                  className="w-full h-10 rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-shalom-cyan"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setSelectedCategory('all')}
                className={`h-9 px-3.5 rounded-full text-xs sm:text-sm font-bold border transition ${
                  selectedCategory === 'all'
                    ? 'bg-shalom-obsidian text-white border-shalom-obsidian'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                Todo
              </button>
              {catalog.categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCategory(cat.id)}
                  className={`h-9 px-3.5 rounded-full text-xs sm:text-sm font-bold border transition ${
                    selectedCategory === cat.id
                      ? 'bg-shalom-obsidian text-white border-shalom-obsidian'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {cat.name}
                </button>
              ))}
            </div>

            {visibleItems.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">
                No se encontraron platillos.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                {visibleItems.map((item) => {
                  const missing = getMissingIngredients(item);
                  const hardBlocked = missing.length > 0 && !item.is_mixed;
                  const mixedWarning = missing.length > 0 && item.is_mixed;
                  const activeSizes = item.sizes.filter((s) => s.is_active);
                  const displayPrice = Number(activeSizes[0]?.price || 0);
                  const qtyInCart = cartSummary.qtyByItem.get(item.id) || 0;
                  const hasOptions =
                    activeSizes.length > 1 ||
                    getApplicableGroups(item).length > 0 ||
                    !isBeverageItem(item);

                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={hardBlocked}
                      onClick={() => handleTapDish(item)}
                      className={`text-left rounded-2xl border p-4 min-h-[104px] flex flex-col justify-between transition ${
                        hardBlocked
                          ? 'bg-slate-100 border-slate-200 opacity-60 cursor-not-allowed'
                          : qtyInCart > 0
                            ? 'bg-sky-50 border-shalom-cyan shadow-sm active:scale-[0.98]'
                            : 'bg-white border-slate-200 hover:border-shalom-cyan hover:shadow-sm active:scale-[0.98]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-sm sm:text-base font-extrabold text-shalom-obsidian leading-tight break-words">
                          {item.name}
                        </span>
                        {qtyInCart > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-shalom-obsidian text-white text-xs font-extrabold shrink-0">
                            {qtyInCart}
                          </span>
                        )}
                      </div>

                      <div className="flex items-end justify-between gap-2 mt-3">
                        <span
                          className={`text-sm font-bold ${
                            hardBlocked ? 'text-red-700' : 'text-slate-600'
                          }`}
                        >
                          {hardBlocked
                            ? 'Agotado'
                            : displayPrice > 0
                              ? formatCurrency(displayPrice)
                              : 'Sin precio'}
                        </span>
                        {mixedWarning ? (
                          <span className="text-[11px] font-bold text-shalom-orange">
                            Mixto ⚠
                          </span>
                        ) : !hardBlocked && hasOptions ? (
                          <span className="text-[11px] font-semibold text-shalom-cyan-dark">
                            Opciones ›
                          </span>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* PASO 3: Revisar y enviar */}
        {step === 3 && (
          <div className="max-w-xl mx-auto space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-2xl font-black text-shalom-obsidian">{customerName}</h2>
                <p className="text-sm font-semibold text-shalom-cyan-dark">
                  {serviceLabel(serviceType, serviceType === 'comer_aqui' ? tableNumber : null)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStep(2)}
                className="h-10 px-3.5 rounded-xl bg-white border border-slate-300 text-shalom-obsidian text-xs font-extrabold hover:bg-slate-50"
              >
                + Agregar más
              </button>
            </div>

            {cartSummary.lines.length === 0 ? (
              <div className="bg-white rounded-3xl border border-slate-200 p-8 text-center space-y-3">
                <p className="text-slate-500 text-sm">Aún no agregas platillos a esta comanda.</p>
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="h-11 px-5 rounded-xl bg-shalom-obsidian text-white text-sm font-bold"
                >
                  Ir al menú
                </button>
              </div>
            ) : (
              <div className="bg-white rounded-3xl border border-slate-200 divide-y divide-slate-100 overflow-hidden shadow-sm">
                {cartSummary.lines.map((line) => (
                  <div key={line.entry.draft_id} className="p-4 flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-extrabold text-shalom-obsidian text-base break-words">
                        {line.itemName}
                        {line.sizeName && line.sizeName !== 'Único' ? (
                          <span className="font-semibold text-slate-500 text-sm">
                            {' '}
                            · {line.sizeName}
                          </span>
                        ) : null}
                      </p>
                      {(line.presLabels.length > 0 || line.mods.length > 0) && (
                        <p className="text-xs text-slate-600">
                          {[...line.presLabels, ...line.mods].join(' · ')}
                        </p>
                      )}
                      {line.entry.notes && (
                        <p className="text-xs text-shalom-orange font-semibold">
                          Nota: {line.entry.notes}
                        </p>
                      )}
                      <div className="pt-2 flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => updateCartQty(line.entry.draft_id, -1)}
                          className="w-8 h-8 rounded-lg border border-slate-300 flex items-center justify-center text-shalom-obsidian"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="w-6 text-center text-sm font-extrabold">
                          {line.entry.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => updateCartQty(line.entry.draft_id, 1)}
                          className="w-8 h-8 rounded-lg border border-slate-300 flex items-center justify-center text-shalom-obsidian"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-2 shrink-0">
                      <span className="font-black text-shalom-obsidian text-base">
                        {formatCurrency(line.lineTotal)}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setCart((prev) => prev.filter((e) => e.draft_id !== line.entry.draft_id))
                        }
                        className="w-8 h-8 rounded-lg bg-red-50 border border-red-200 text-red-600 flex items-center justify-center"
                        title="Quitar"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <label className="block text-xs font-bold uppercase tracking-wide text-slate-500 mb-1.5">
                Nota general del pedido (opcional)
              </label>
              <input
                value={orderNotes}
                onChange={(e) => setOrderNotes(e.target.value)}
                placeholder="Ej. Entregar todo junto, cubiertos extra..."
                className="w-full h-11 rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4 flex items-center justify-between">
              <span className="text-lg font-medium text-slate-700">Total</span>
              <span className="text-3xl font-black text-shalom-obsidian">
                {formatCurrency(cartSummary.total)}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Footer fijo para pasos 2 y 3 */}
      {step === 2 && (
        <div className="sticky bottom-0 shrink-0 bg-white border-t border-slate-200 px-3 sm:px-4 pt-3 safe-pb shadow-[0_-4px_16px_rgba(0,0,0,0.06)]">
          <div className="max-w-6xl mx-auto flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="h-12 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-bold flex items-center gap-1.5"
            >
              <ArrowLeft className="w-4 h-4" />
              Atrás
            </button>
            <button
              type="button"
              disabled={cartSummary.count === 0}
              onClick={() => goToStep(3)}
              className="flex-1 sm:flex-initial sm:min-w-[240px] h-12 px-5 rounded-xl bg-shalom-obsidian hover:bg-shalom-deep disabled:bg-slate-300 text-white text-sm sm:text-base font-extrabold flex items-center justify-center gap-2 transition active:scale-[0.98]"
            >
              <span>
                Revisar ({cartSummary.count}) · {formatCurrency(cartSummary.total)}
              </span>
              <ArrowRight className="w-4 h-4 text-shalom-cyan" />
            </button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="sticky bottom-0 shrink-0 bg-white border-t border-slate-200 px-3 sm:px-4 pt-3 safe-pb shadow-[0_-4px_16px_rgba(0,0,0,0.06)]">
          <div className="max-w-xl mx-auto flex items-center gap-3">
            <button
              type="button"
              onClick={() => setStep(2)}
              className="h-14 px-4 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-bold flex items-center gap-1.5"
            >
              <ArrowLeft className="w-4 h-4" />
              Menú
            </button>
            <button
              type="button"
              disabled={sending || cartSummary.lines.length === 0}
              onClick={() => void handleSend()}
              className="flex-1 h-14 rounded-2xl bg-shalom-obsidian hover:bg-shalom-deep disabled:bg-slate-300 text-white text-base sm:text-lg font-extrabold flex items-center justify-center gap-2 active:scale-[0.98] transition"
            >
              <Send className="w-5 h-5 text-shalom-cyan" />
              <span>{sending ? 'Enviando...' : 'Enviar a cocina'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Hoja / Modal de personalización de platillo */}
      {modalItem && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl max-h-[90dvh] flex flex-col overflow-hidden">
            <div className="shrink-0 bg-shalom-obsidian text-white px-5 py-4 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-lg font-extrabold truncate">{modalItem.name}</h3>
                {getMissingIngredients(modalItem).length > 0 && modalItem.is_mixed && (
                  <p className="text-xs text-shalom-amber font-semibold">
                    Mixto: sin {getMissingIngredients(modalItem).join(', ')} (ofrecer cambio)
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={closeModal}
                className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 flex-1">
              {modalError && (
                <div className="rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm px-3 py-2 font-semibold">
                  {modalError}
                </div>
              )}

              {/* Tamaños (si hay más de 1) */}
              {modalItem.sizes.filter((s) => s.is_active).length > 1 && (
                <div className="space-y-2">
                  <p className="text-xs font-extrabold uppercase tracking-wide text-slate-600">
                    Tamaño <span className="text-shalom-orange">*</span>
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {modalItem.sizes
                      .filter((s) => s.is_active)
                      .map((size) => (
                        <button
                          key={size.id}
                          type="button"
                          onClick={() => setModalSizeId(size.id)}
                          className={`h-11 px-4 rounded-xl text-sm font-bold border transition ${
                            modalSizeId === size.id
                              ? 'bg-shalom-obsidian text-white border-shalom-obsidian'
                              : 'bg-white text-shalom-obsidian border-slate-300'
                          }`}
                        >
                          {size.name}
                          {size.price > 0 ? ` · ${formatCurrency(size.price)}` : ''}
                        </button>
                      ))}
                  </div>
                </div>
              )}

              {/* Opciones obligatorias (Tostitos, Salsa, Sabor, Modalidad para llevar) */}
              {getApplicableGroups(modalItem).map((group) => (
                <div key={group.id} className="space-y-2">
                  <p className="text-xs font-extrabold uppercase tracking-wide text-slate-600">
                    {group.name}{' '}
                    {group.is_required && <span className="text-shalom-orange">*</span>}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {group.options.map((opt) => {
                      if (!opt.is_active) {
                        return (
                          <span
                            key={opt.id}
                            className="h-10 px-3.5 rounded-xl text-xs font-bold border border-red-200 bg-red-50 text-red-600 flex items-center line-through opacity-80"
                          >
                            {opt.label} · Agotada
                          </span>
                        );
                      }
                      const selected = modalPresentations[group.id] === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            setModalPresentations((prev) => ({
                              ...prev,
                              [group.id]: opt.id,
                            }))
                          }
                          className={`h-11 px-3.5 rounded-xl text-sm font-bold border transition ${
                            selected
                              ? 'bg-shalom-cyan text-white border-shalom-cyan-dark'
                              : 'bg-sky-50/60 text-shalom-obsidian border-sky-200'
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
              {!isBeverageItem(modalItem) && (
                <div className="space-y-2">
                  <p className="text-xs font-extrabold uppercase tracking-wide text-slate-600">
                    Opciones rápidas (opcional)
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {catalog.modifiers
                      .filter((m) => m.is_active)
                      .map((mod) => {
                        const active = modalModifiers.includes(mod.id);
                        return (
                          <button
                            key={mod.id}
                            type="button"
                            onClick={() =>
                              setModalModifiers((prev) =>
                                active ? prev.filter((id) => id !== mod.id) : [...prev, mod.id],
                              )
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
                </div>
              )}

              <div>
                <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 mb-1.5">
                  Nota para cocina (opcional)
                </label>
                <input
                  value={modalNotes}
                  onChange={(e) => setModalNotes(e.target.value)}
                  placeholder="Ej. Bien frío, salsa muy aparte..."
                  className="w-full h-11 rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
            </div>

            <div className="shrink-0 p-4 border-t border-slate-200 bg-white safe-pb flex items-center gap-3">
              <div className="flex items-center gap-2 border border-slate-300 rounded-xl px-1.5 h-12">
                <button
                  type="button"
                  onClick={() => setModalQty((q) => Math.max(1, q - 1))}
                  className="w-9 h-9 rounded-lg hover:bg-slate-100 flex items-center justify-center text-shalom-obsidian"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <span className="w-6 text-center text-base font-extrabold">{modalQty}</span>
                <button
                  type="button"
                  onClick={() => setModalQty((q) => q + 1)}
                  className="w-9 h-9 rounded-lg hover:bg-slate-100 flex items-center justify-center text-shalom-obsidian"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
              <button
                type="button"
                onClick={confirmModalAdd}
                className="flex-1 h-12 rounded-xl bg-shalom-obsidian hover:bg-shalom-deep text-white text-sm sm:text-base font-extrabold active:scale-[0.98] transition"
              >
                Agregar · {formatCurrency(modalPriceTotal)}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmCancelOpen && (
        <div className="fixed inset-0 z-[75] bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-sm p-5 space-y-4 text-center">
            <h3 className="text-lg font-black text-shalom-obsidian">
              ¿Cancelar este pedido?
            </h3>
            <p className="text-sm text-slate-600">
              Tienes <strong>{cart.length}</strong>{' '}
              {cart.length === 1 ? 'platillo agregado' : 'platillos agregados'}. Si sales ahora se
              perderán.
            </p>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmCancelOpen(false)}
                className="h-11 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-bold"
              >
                Seguir editando
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmCancelOpen(false);
                  setCart([]);
                  setStep(1);
                  if (onCancel) onCancel();
                }}
                className="h-11 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-extrabold"
              >
                Cancelar pedido
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
