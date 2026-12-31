export function formatFolio(folio: number): string {
  return `#${String(folio).padStart(6, '0')}`;
}

export function formatCurrency(amount: number): string {
  const num = Number(amount || 0);
  return new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
    minimumFractionDigits: num % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function formatTime(isoDate: string): string {
  return new Intl.DateTimeFormat('es-MX', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(isoDate));
}

export function formatShortDate(isoDate: string): string {
  return new Intl.DateTimeFormat('es-MX', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(isoDate));
}

export function roleLabel(role: string): string {
  switch (role) {
    case 'barra':
      return 'Barra y caja';
    case 'mesero':
      return 'Mesero';
    case 'cocina':
      return 'Cocina · barra fría';
    case 'admin':
      return 'Administrador';
    default:
      return role;
  }
}

export function serviceLabel(serviceType: 'comer_aqui' | 'para_llevar', tableNumber: string | null): string {
  if (serviceType === 'para_llevar') return 'Para llevar';
  const raw = (tableNumber || '').trim();
  if (!raw) return 'Para comer aquí';
  const normalized = /^mesa\b/i.test(raw) ? raw.replace(/^mesa\b/i, 'Mesa') : `Mesa ${raw}`;
  return `Para comer aquí ${normalized}`;
}

export function prepStatusLabel(status: string): string {
  switch (status) {
    case 'en_cola':
      return 'En cola';
    case 'en_preparacion':
      return 'En preparación';
    case 'listo':
      return 'Listo ✓';
    case 'entregado':
      return 'Entregado';
    case 'cancelado':
      return 'Cancelado';
    default:
      return status;
  }
}

export function paymentMethodLabel(method?: string): string {
  if (method === 'efectivo') return 'Efectivo';
  if (method === 'transferencia') return 'Transferencia';
  return '';
}

export function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
