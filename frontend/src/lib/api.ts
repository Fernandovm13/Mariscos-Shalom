import { supabase } from './supabase';
import type {
  CashCutReport,
  CatalogBundle,
  KitchenOrder,
  LocationInfo,
  MenuCategory,
  MenuItemFull,
  MenuItemSize,
  MenuModifier,
  MenuPresentationGroup,
  MenuPresentationOption,
  OpenAccount,
  OrderFull,
  OrderItem,
  PaymentMethod,
  PaymentRecord,
  PrepStatus,
  ServiceType,
} from '../types/domain';

function requireClient() {
  if (!supabase) {
    throw new Error('Supabase no está configurado en frontend/.env.');
  }
  return supabase;
}

export async function fetchLocations(): Promise<LocationInfo[]> {
  const client = requireClient();
  const { data, error } = await client
    .from('locations')
    .select('*')
    .eq('is_active', true)
    .order('sort_order', { ascending: true });
  if (error) return [];
  return (data || []) as LocationInfo[];
}

export async function fetchCatalog(locationId?: string | null): Promise<CatalogBundle> {
  const client = requireClient();

  const [
    catRes,
    itemsRes,
    sizesRes,
    linksRes,
    modsRes,
    ingsRes,
    locIngsRes,
    groupsRes,
    optionsRes,
  ] = await Promise.all([
    client.from('menu_categories').select('*').order('sort_order', { ascending: true }),
    client.from('menu_items').select('*').order('sort_order', { ascending: true }),
    client.from('menu_item_sizes').select('*').order('sort_order', { ascending: true }),
    client.from('menu_item_ingredients').select('menu_item_id, ingredient_id'),
    client.from('menu_modifiers').select('*').order('sort_order', { ascending: true }),
    client.from('ingredients').select('*').eq('is_active', true).order('name', { ascending: true }),
    locationId
      ? client.from('location_ingredients').select('ingredient_id, is_available').eq('location_id', locationId)
      : Promise.resolve({ data: null, error: null }),
    client.from('menu_presentation_groups').select('*'),
    client.from('menu_presentation_options').select('*').order('sort_order', { ascending: true }),
  ]);

  const anyErr =
    catRes.error ||
    itemsRes.error ||
    sizesRes.error ||
    linksRes.error ||
    modsRes.error ||
    ingsRes.error ||
    groupsRes.error ||
    optionsRes.error;
  if (anyErr) throw new Error(anyErr.message);

  const locAvailMap = new Map<string, boolean>();
  if (locIngsRes.data && !locIngsRes.error) {
    for (const row of locIngsRes.data as Array<{ ingredient_id: string; is_available: boolean }>) {
      locAvailMap.set(row.ingredient_id, row.is_available);
    }
  }

  const ingredients = (ingsRes.data || []).map((ing) => ({
    ...ing,
    is_available: locAvailMap.has(ing.id) ? Boolean(locAvailMap.get(ing.id)) : ing.is_available,
  }));

  const sizesByItem = new Map<string, MenuItemSize[]>();
  for (const s of (sizesRes.data || []) as MenuItemSize[]) {
    const arr = sizesByItem.get(s.menu_item_id) || [];
    arr.push({ ...s, price: Number(s.price) });
    sizesByItem.set(s.menu_item_id, arr);
  }

  const ingsByItem = new Map<string, string[]>();
  for (const l of (linksRes.data || []) as Array<{ menu_item_id: string; ingredient_id: string }>) {
    const arr = ingsByItem.get(l.menu_item_id) || [];
    arr.push(l.ingredient_id);
    ingsByItem.set(l.menu_item_id, arr);
  }

  const optsByGroup = new Map<string, MenuPresentationOption[]>();
  for (const o of (optionsRes.data || []) as MenuPresentationOption[]) {
    const arr = optsByGroup.get(o.group_id) || [];
    arr.push({ ...o, extra_price: Number(o.extra_price) });
    optsByGroup.set(o.group_id, arr);
  }

  const groupsByItem = new Map<string, MenuPresentationGroup[]>();
  for (const g of (groupsRes.data || []) as Omit<MenuPresentationGroup, 'options'>[]) {
    const arr = groupsByItem.get(g.menu_item_id) || [];
    arr.push({ ...g, options: optsByGroup.get(g.id) || [] });
    groupsByItem.set(g.menu_item_id, arr);
  }

  const items: MenuItemFull[] = ((itemsRes.data || []) as Omit<
    MenuItemFull,
    'sizes' | 'ingredient_ids' | 'presentation_groups'
  >[]).map((item) => ({
    ...item,
    sizes: sizesByItem.get(item.id) || [],
    ingredient_ids: ingsByItem.get(item.id) || [],
    presentation_groups: groupsByItem.get(item.id) || [],
  }));

  return {
    categories: (catRes.data || []) as MenuCategory[],
    items,
    modifiers: (modsRes.data || []) as MenuModifier[],
    ingredients,
  };
}

export async function fetchOrders(locationId?: string | null): Promise<{ orders: OrderFull[]; openAccounts: OpenAccount[] }> {
  const client = requireClient();

  let ordersQuery = client.from('orders').select('*').order('created_at', { ascending: false }).limit(200);
  let accountsQuery = client.from('accounts').select('*').eq('is_closed', false).order('opened_at', { ascending: false });
  if (locationId) {
    ordersQuery = ordersQuery.eq('location_id', locationId);
    accountsQuery = accountsQuery.eq('location_id', locationId);
  }

  const [ordersRes, itemsRes, paymentsRes, accountsRes] = await Promise.all([
    ordersQuery,
    client.from('order_items').select('*').order('created_at', { ascending: true }),
    client.from('payments').select('*'),
    accountsQuery,
  ]);

  const anyErr = ordersRes.error || itemsRes.error || paymentsRes.error || accountsRes.error;
  if (anyErr) throw new Error(anyErr.message);

  const itemsByOrder = new Map<string, OrderItem[]>();
  for (const oi of (itemsRes.data || []) as OrderItem[]) {
    const arr = itemsByOrder.get(oi.order_id) || [];
    arr.push({
      ...oi,
      unit_price_snapshot: Number(oi.unit_price_snapshot),
      extra_price_snapshot: Number(oi.extra_price_snapshot),
      line_total: Number(oi.line_total),
    });
    itemsByOrder.set(oi.order_id, arr);
  }

  const payByOrder = new Map<string, PaymentRecord>();
  for (const p of (paymentsRes.data || []) as PaymentRecord[]) {
    payByOrder.set(p.order_id, {
      ...p,
      amount_due: Number(p.amount_due),
      cash_received: p.cash_received === null ? null : Number(p.cash_received),
      change_given: p.change_given === null ? null : Number(p.change_given),
    });
  }

  const orders: OrderFull[] = ((ordersRes.data || []) as Omit<OrderFull, 'items' | 'payment'>[]).map(
    (o) => ({
      ...o,
      total_amount: Number(o.total_amount),
      items: itemsByOrder.get(o.id) || [],
      payment: payByOrder.get(o.id),
    }),
  );

  return {
    orders,
    openAccounts: (accountsRes.data || []) as OpenAccount[],
  };
}

export async function fetchKitchenOrders(sessionToken: string, locationId?: string | null): Promise<KitchenOrder[]> {
  const client = requireClient();
  const { data, error } = await client.rpc('get_kitchen_orders', {
    p_session_token: sessionToken,
    p_location_id: locationId || null,
  });
  if (error) throw new Error(error.message);
  return (data || []) as KitchenOrder[];
}

export async function fetchActiveCooksCount(locationId?: string | null): Promise<number> {
  const client = requireClient();
  const { data, error } = await client.rpc('get_active_cooks_count', {
    p_location_id: locationId || null,
  });
  if (error) return 1;
  return Number(data || 0);
}

export async function createOrderRpc(params: {
  sessionToken: string;
  clientRequestId: string;
  customerName: string;
  tableNumber: string;
  serviceType: ServiceType;
  accountId: string | null;
  locationId?: string | null;
  notes: string;
  items: Array<{
    menu_item_id: string;
    menu_item_size_id: string;
    quantity: number;
    modifier_ids: string[];
    presentation_option_ids: string[];
    notes: string;
  }>;
}): Promise<{ order_id: string; folio: number; total_amount: number; duplicate_prevented: boolean }> {
  const client = requireClient();
  const { data, error } = await client.rpc('create_order', {
    p_session_token: params.sessionToken,
    p_client_request_id: params.clientRequestId,
    p_customer_name: params.customerName,
    p_table_number: params.tableNumber || null,
    p_service_type: params.serviceType,
    p_items: params.items,
    p_account_id: params.accountId,
    p_notes: params.notes || null,
    p_location_id: params.locationId || null,
  });
  if (error) throw new Error(error.message);
  return data as {
    order_id: string;
    folio: number;
    total_amount: number;
    duplicate_prevented: boolean;
  };
}

export async function acceptNextOrderRpc(sessionToken: string, locationId?: string | null): Promise<{ accepted: boolean; folio?: number; reason?: string }> {
  const client = requireClient();
  const { data, error } = await client.rpc('accept_next_order', {
    p_session_token: sessionToken,
    p_location_id: locationId || null,
  });
  if (error) throw new Error(error.message);
  return data as { accepted: boolean; folio?: number; reason?: string };
}

export async function setCookShiftRpc(sessionToken: string, onShift: boolean, locationId?: string | null) {
  const client = requireClient();
  const { data, error } = await client.rpc('set_cook_shift', {
    p_session_token: sessionToken,
    p_on_shift: onShift,
    p_location_id: locationId || null,
  });
  if (error) throw new Error(error.message);
  return data as { on_shift: boolean; location_id?: string; released_orders: number };
}

export async function setStaffShiftRpc(sessionToken: string, onShift: boolean, locationId?: string | null) {
  const client = requireClient();
  const { data, error } = await client.rpc('set_staff_shift', {
    p_session_token: sessionToken,
    p_on_shift: onShift,
    p_location_id: locationId || null,
  });
  if (error) {
    // Fallback local si aún no se ha ejecutado 008_staff_shift.sql en Supabase
    if (error.message.toLowerCase().includes('could not find the function')) {
      return { on_shift: onShift, location_id: locationId || undefined };
    }
    throw new Error(error.message);
  }
  return data as { on_shift: boolean; location_id?: string };
}

export async function updateOrderStatusRpc(
  sessionToken: string,
  orderId: string,
  newStatus: PrepStatus,
  cancelReason?: string,
) {
  const client = requireClient();
  const { data, error } = await client.rpc('update_order_status', {
    p_session_token: sessionToken,
    p_order_id: orderId,
    p_new_status: newStatus,
    p_cancel_reason: cancelReason || null,
  });
  if (error) throw new Error(error.message);
  return data;
}

export async function requestOrderChangeRpc(sessionToken: string, orderId: string, summary: string) {
  const client = requireClient();
  const { data, error } = await client.rpc('request_order_change', {
    p_session_token: sessionToken,
    p_order_id: orderId,
    p_summary: summary,
  });
  if (error) throw new Error(error.message);
  return data as { order_id: string; requires_kitchen_confirmation: boolean };
}

export async function confirmOrderChangeRpc(sessionToken: string, orderId: string) {
  const client = requireClient();
  const { data, error } = await client.rpc('confirm_order_change', {
    p_session_token: sessionToken,
    p_order_id: orderId,
  });
  if (error) throw new Error(error.message);
  return data;
}

export async function toggleIngredientRpc(
  sessionToken: string,
  ingredientId: string,
  isAvailable: boolean,
  locationId?: string | null,
) {
  const client = requireClient();
  const { data, error } = await client.rpc('toggle_ingredient_availability', {
    p_session_token: sessionToken,
    p_ingredient_id: ingredientId,
    p_is_available: isAvailable,
    p_location_id: locationId || null,
  });
  if (error) throw new Error(error.message);
  return data as { ingredient_id: string; is_available: boolean; alerted_orders: number };
}

export async function recordPaymentRpc(params: {
  sessionToken: string;
  orderId: string;
  method: PaymentMethod;
  cashReceived?: number;
  transferVerified?: boolean;
}) {
  const client = requireClient();
  const { data, error } = await client.rpc('record_payment', {
    p_session_token: params.sessionToken,
    p_order_id: params.orderId,
    p_method: params.method,
    p_cash_received: params.method === 'efectivo' ? params.cashReceived : null,
    p_transfer_verified: params.method === 'transferencia' ? Boolean(params.transferVerified) : false,
  });
  if (error) throw new Error(error.message);
  return data as { order_id: string; folio: number; method: PaymentMethod; amount_due: number; change_given: number };
}

export async function payAccountRpc(params: {
  sessionToken: string;
  accountId: string;
  method: PaymentMethod;
  cashReceived?: number;
  transferVerified?: boolean;
}) {
  const client = requireClient();
  const { data, error } = await client.rpc('pay_account', {
    p_session_token: params.sessionToken,
    p_account_id: params.accountId,
    p_method: params.method,
    p_cash_received: params.method === 'efectivo' ? params.cashReceived : null,
    p_transfer_verified: params.method === 'transferencia' ? Boolean(params.transferVerified) : false,
  });
  if (error) throw new Error(error.message);
  return data as { account_id: string; orders_paid: number; method: PaymentMethod; amount_due: number; change_given: number };
}

export async function fetchDailyCashCutRpc(
  sessionToken: string,
  date: string,
  locationId?: string | null,
): Promise<CashCutReport> {
  const client = requireClient();
  const { data, error } = await client.rpc('get_daily_cash_cut', {
    p_session_token: sessionToken,
    p_date: date,
    p_location_id: locationId || null,
  });
  if (error) throw new Error(error.message);
  return data as CashCutReport;
}

export async function adminUpdateSizePriceRpc(
  sessionToken: string,
  sizeId: string,
  price: number,
  isActive: boolean,
) {
  const client = requireClient();
  const { error } = await client.rpc('admin_update_size_price', {
    p_session_token: sessionToken,
    p_size_id: sizeId,
    p_price: price,
    p_is_active: isActive,
  });
  if (error) throw new Error(error.message);
}

export async function adminToggleMenuItemRpc(sessionToken: string, menuItemId: string, isActive: boolean) {
  const client = requireClient();
  const { error } = await client.rpc('admin_toggle_menu_item', {
    p_session_token: sessionToken,
    p_menu_item_id: menuItemId,
    p_is_active: isActive,
  });
  if (error) throw new Error(error.message);
}

export async function adminAddMenuItemRpc(params: {
  sessionToken: string;
  categoryId: string;
  name: string;
  sizeName: string;
  price: number;
  isMixed: boolean;
}) {
  const client = requireClient();
  const { error } = await client.rpc('admin_add_menu_item', {
    p_session_token: params.sessionToken,
    p_category_id: params.categoryId,
    p_name: params.name,
    p_size_name: params.sizeName,
    p_price: params.price,
    p_is_mixed: params.isMixed,
  });
  if (error) throw new Error(error.message);
}

export async function adminAddSizeRpc(sessionToken: string, menuItemId: string, sizeName: string, price: number) {
  const client = requireClient();
  const { error } = await client.rpc('admin_add_size', {
    p_session_token: sessionToken,
    p_menu_item_id: menuItemId,
    p_size_name: sizeName,
    p_price: price,
  });
  if (error) throw new Error(error.message);
}

export async function adminAddModifierRpc(sessionToken: string, name: string) {
  const client = requireClient();
  const { error } = await client.rpc('admin_add_modifier', {
    p_session_token: sessionToken,
    p_name: name,
  });
  if (error) throw new Error(error.message);
}

export async function adminAddIngredientRpc(sessionToken: string, name: string) {
  const client = requireClient();
  const { error } = await client.rpc('admin_add_ingredient', {
    p_session_token: sessionToken,
    p_name: name,
  });
  if (error) throw new Error(error.message);
}

export interface CashCutDetails {
  paidOrders: OrderFull[];
  pendingOrders: OrderFull[];
  cancelledOrders: OrderFull[];
}

export async function fetchCashCutDetails(date: string, locationId?: string | null): Promise<CashCutDetails> {
  const client = requireClient();
  const startIso = `${date}T00:00:00.000Z`;
  const endDate = new Date(`${date}T00:00:00.000Z`);
  endDate.setUTCDate(endDate.getUTCDate() + 1);
  const endIso = endDate.toISOString();

  let payQuery = client
    .from('payments')
    .select('*')
    .gte('recorded_at', startIso)
    .lt('recorded_at', endIso)
    .order('recorded_at', { ascending: false });
  let createdQuery = client
    .from('orders')
    .select('*')
    .gte('created_at', startIso)
    .lt('created_at', endIso)
    .order('created_at', { ascending: false });

  if (locationId) {
    payQuery = payQuery.eq('location_id', locationId);
    createdQuery = createdQuery.eq('location_id', locationId);
  }

  const [payRes, createdOrdersRes] = await Promise.all([payQuery, createdQuery]);

  const firstErr = payRes.error || createdOrdersRes.error;
  if (firstErr) throw new Error(firstErr.message);

  const dayPayments = ((payRes.data || []) as PaymentRecord[]).map((p) => ({
    ...p,
    amount_due: Number(p.amount_due),
    cash_received: p.cash_received === null ? null : Number(p.cash_received),
    change_given: p.change_given === null ? null : Number(p.change_given),
  }));

  const payByOrder = new Map<string, PaymentRecord>();
  for (const p of dayPayments) {
    payByOrder.set(p.order_id, p);
  }

  const createdOrders = ((createdOrdersRes.data || []) as Omit<OrderFull, 'items' | 'payment'>[]).map(
    (o) => ({ ...o, total_amount: Number(o.total_amount) }),
  );

  // Asegurar que las órdenes pagadas hoy (incluso si se crearon antes) también estén cargadas
  const createdIds = new Set(createdOrders.map((o) => o.id));
  const missingPaidIds = dayPayments
    .map((p) => p.order_id)
    .filter((id) => !createdIds.has(id));

  let extraPaidOrders: Array<Omit<OrderFull, 'items' | 'payment'>> = [];
  if (missingPaidIds.length > 0) {
    const extraRes = await client.from('orders').select('*').in('id', missingPaidIds);
    if (extraRes.error) throw new Error(extraRes.error.message);
    extraPaidOrders = ((extraRes.data || []) as Omit<OrderFull, 'items' | 'payment'>[]).map((o) => ({
      ...o,
      total_amount: Number(o.total_amount),
    }));
  }

  const allOrdersRaw = [...createdOrders, ...extraPaidOrders];
  const allOrderIds = allOrdersRaw.map((o) => o.id);

  const itemsByOrder = new Map<string, OrderItem[]>();
  if (allOrderIds.length > 0) {
    const itemsRes = await client
      .from('order_items')
      .select('*')
      .in('order_id', allOrderIds)
      .order('created_at', { ascending: true });
    if (itemsRes.error) throw new Error(itemsRes.error.message);

    for (const oi of (itemsRes.data || []) as OrderItem[]) {
      const arr = itemsByOrder.get(oi.order_id) || [];
      arr.push({
        ...oi,
        unit_price_snapshot: Number(oi.unit_price_snapshot),
        extra_price_snapshot: Number(oi.extra_price_snapshot),
        line_total: Number(oi.line_total),
      });
      itemsByOrder.set(oi.order_id, arr);
    }
  }

  const byId = new Map<string, OrderFull>();
  for (const raw of allOrdersRaw) {
    byId.set(raw.id, {
      ...raw,
      items: itemsByOrder.get(raw.id) || [],
      payment: payByOrder.get(raw.id),
    });
  }

  const paidOrders: OrderFull[] = dayPayments
    .map((p) => byId.get(p.order_id))
    .filter((o): o is OrderFull => Boolean(o));

  const pendingOrders: OrderFull[] = createdOrders
    .filter((o) => o.prep_status !== 'cancelado' && o.payment_status === 'pendiente')
    .map((o) => byId.get(o.id)!)
    .filter(Boolean);

  const cancelledOrders: OrderFull[] = createdOrders
    .filter((o) => o.prep_status === 'cancelado')
    .map((o) => byId.get(o.id)!)
    .filter(Boolean);

  return { paidOrders, pendingOrders, cancelledOrders };
}

export async function adminAddPresentationOptionRpc(
  sessionToken: string,
  groupId: string,
  label: string,
  extraPrice = 0,
) {
  const client = requireClient();
  const { error } = await client.rpc('admin_add_presentation_option', {
    p_session_token: sessionToken,
    p_group_id: groupId,
    p_label: label,
    p_extra_price: extraPrice,
  });
  if (error) throw new Error(error.message);
}

export async function adminTogglePresentationOptionRpc(
  sessionToken: string,
  optionId: string,
  isActive: boolean,
) {
  const client = requireClient();
  const { error } = await client.rpc('admin_toggle_presentation_option', {
    p_session_token: sessionToken,
    p_option_id: optionId,
    p_is_active: isActive,
  });
  if (error) throw new Error(error.message);
}

export async function adminDeletePresentationOptionRpc(
  sessionToken: string,
  optionId: string,
) {
  const client = requireClient();
  const { error } = await client.rpc('admin_delete_presentation_option', {
    p_session_token: sessionToken,
    p_option_id: optionId,
  });
  if (error) throw new Error(error.message);
}

export async function fetchInventory(date: string, locationId?: string | null): Promise<{
  items: import('../types/domain').InventoryItem[];
  records: import('../types/domain').InventoryDailyRecord[];
}> {
  const client = requireClient();
  let recQuery = client.from('inventory_daily_records').select('*').eq('inventory_date', date);
  if (locationId) {
    recQuery = recQuery.eq('location_id', locationId);
  }
  const [itemsRes, recRes] = await Promise.all([
    client
      .from('inventory_items')
      .select('*')
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true }),
    recQuery,
  ]);

  const err = itemsRes.error || recRes.error;
  if (err) throw new Error(err.message);

  const records = (recRes.data || []).map((r) => ({
    ...r,
    opening_qty: r.opening_qty === null ? null : Number(r.opening_qty),
    closing_qty: r.closing_qty === null ? null : Number(r.closing_qty),
  }));

  return {
    items: (itemsRes.data || []) as import('../types/domain').InventoryItem[],
    records: records as import('../types/domain').InventoryDailyRecord[],
  };
}

export async function saveInventoryEntriesRpc(params: {
  sessionToken: string;
  date: string;
  mode: 'opening' | 'closing';
  locationId?: string | null;
  entries: Array<{ item_id: string; qty: string }>;
}) {
  const client = requireClient();
  const { data, error } = await client.rpc('save_inventory_entries', {
    p_session_token: params.sessionToken,
    p_date: params.date,
    p_mode: params.mode,
    p_entries: params.entries,
    p_location_id: params.locationId || null,
  });
  if (error) throw new Error(error.message);
  return data as { date: string; mode: string; saved_count: number };
}
