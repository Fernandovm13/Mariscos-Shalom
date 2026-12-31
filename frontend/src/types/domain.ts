export type StaffRole = 'barra' | 'mesero' | 'cocina' | 'admin';

export type ServiceType = 'comer_aqui' | 'para_llevar';

export type PresentationScope = 'comer_aqui' | 'para_llevar' | 'ambos';

export type PrepStatus =
  | 'en_cola'
  | 'en_preparacion'
  | 'listo'
  | 'entregado'
  | 'cancelado';

export type PaymentStatus = 'pendiente' | 'pagado';

export type PaymentMethod = 'efectivo' | 'transferencia';

export interface LocationInfo {
  id: string;
  code: string;
  name: string;
  is_express: boolean;
  is_active: boolean;
  sort_order: number;
}

export interface StaffUser {
  id: string;
  name: string;
  role: StaffRole;
  on_shift: boolean;
  default_location_id?: string | null;
  current_location_id?: string | null;
  location_name?: string | null;
  location_code?: string | null;
}

export interface StaffSession {
  session_token: string;
  user: StaffUser;
}

export interface Ingredient {
  id: string;
  name: string;
  is_available: boolean;
  is_active: boolean;
}

export interface MenuCategory {
  id: string;
  name: string;
  sort_order: number;
  is_active: boolean;
}

export interface MenuModifier {
  id: string;
  name: string;
  sort_order: number;
  is_active: boolean;
}

export interface MenuItemSize {
  id: string;
  menu_item_id: string;
  name: string;
  price: number;
  sort_order: number;
  is_active: boolean;
}

export interface MenuPresentationOption {
  id: string;
  group_id: string;
  label: string;
  extra_price: number;
  sort_order: number;
  is_active: boolean;
}

export interface MenuPresentationGroup {
  id: string;
  menu_item_id: string;
  name: string;
  applies_to: PresentationScope;
  is_required: boolean;
  is_active: boolean;
  options: MenuPresentationOption[];
}

export interface MenuItemFull {
  id: string;
  category_id: string;
  name: string;
  description: string | null;
  is_mixed: boolean;
  sort_order: number;
  is_active: boolean;
  sizes: MenuItemSize[];
  ingredient_ids: string[];
  presentation_groups: MenuPresentationGroup[];
}

export interface ModifierSnapshot {
  id: string;
  name: string;
}

export interface PresentationSnapshot {
  group_name: string;
  option_id: string;
  label: string;
  extra_price: number;
}

export interface OrderItem {
  id: string;
  order_id: string;
  menu_item_id: string;
  menu_item_size_id: string;
  quantity: number;
  item_name_snapshot: string;
  size_name_snapshot: string;
  unit_price_snapshot: number;
  extra_price_snapshot: number;
  line_total: number;
  modifiers_snapshot: ModifierSnapshot[];
  presentations_snapshot: PresentationSnapshot[];
  notes: string | null;
  created_at: string;
}

export interface PaymentRecord {
  id: string;
  order_id: string;
  account_id: string;
  method: PaymentMethod;
  amount_due: number;
  cash_received: number | null;
  change_given: number | null;
  transfer_verified: boolean;
  recorded_by: string;
  recorded_at: string;
}

export interface OrderFull {
  id: string;
  folio: number;
  account_id: string;
  location_id?: string | null;
  customer_name: string;
  table_number: string | null;
  service_type: ServiceType;
  prep_status: PrepStatus;
  payment_status: PaymentStatus;
  total_amount: number;
  notes: string | null;
  assigned_cook_id: string | null;
  change_pending: boolean;
  change_summary: string | null;
  has_out_of_stock_alert: boolean;
  cancel_reason: string | null;
  created_by?: string | null;
  created_at: string;
  accepted_at: string | null;
  ready_at: string | null;
  delivered_at: string | null;
  paid_at: string | null;
  items: OrderItem[];
  payment?: PaymentRecord;
}

export interface OpenAccount {
  id: string;
  location_id?: string | null;
  customer_name: string;
  table_number: string | null;
  service_type: ServiceType;
  is_closed: boolean;
  opened_at: string;
}

export interface KitchenOrderItem {
  id: string;
  quantity: number;
  item_name: string;
  size_name: string;
  modifiers: ModifierSnapshot[];
  presentations: PresentationSnapshot[];
  notes: string | null;
}

export interface KitchenOrder {
  id: string;
  folio: number;
  customer_name: string;
  table_number: string | null;
  service_type: ServiceType;
  prep_status: 'en_cola' | 'en_preparacion' | 'listo';
  notes: string | null;
  assigned_cook_id: string | null;
  change_pending: boolean;
  change_summary: string | null;
  has_out_of_stock_alert: boolean;
  created_at: string;
  accepted_at: string | null;
  ready_at: string | null;
  items: KitchenOrderItem[];
}

export interface CashCutReport {
  date: string;
  sales_total: number;
  efectivo_total: number;
  transferencias_total: number;
  by_user: Array<{
    staff_id: string;
    name: string;
    role: StaffRole;
    payments_count: number;
    total: number;
    efectivo: number;
    transferencias: number;
  }>;
  pending_count: number;
  pending_total: number;
  cancelled_count: number;
}

export interface CatalogBundle {
  categories: MenuCategory[];
  items: MenuItemFull[];
  modifiers: MenuModifier[];
  ingredients: Ingredient[];
}

export interface DraftOrderItem {
  draft_id: string;
  menu_item_id: string;
  menu_item_size_id: string;
  quantity: number;
  modifier_ids: string[];
  presentation_option_ids: Record<string, string>; // group_id -> option_id
  notes: string;
}

export interface InventoryItem {
  id: string;
  category: string;
  name: string;
  unit: string;
  sort_order: number;
  is_active: boolean;
}

export interface InventoryDailyRecord {
  id: string;
  inventory_date: string;
  item_id: string;
  opening_qty: number | null;
  closing_qty: number | null;
  updated_at: string;
}
