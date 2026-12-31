import {
  formatCurrency,
  formatFolio,
  formatShortDate,
  formatTime,
  paymentMethodLabel,
  serviceLabel,
} from './format';
import type { OrderFull } from '../types/domain';

// Tipos mínimos de Web Bluetooth (no incluidos por defecto en lib.dom.d.ts)
interface BtCharacteristic {
  uuid: string;
  properties: {
    write: boolean;
    writeWithoutResponse: boolean;
  };
  writeValue(value: BufferSource): Promise<void>;
  writeValueWithoutResponse?(value: BufferSource): Promise<void>;
}

interface BtService {
  uuid: string;
  getCharacteristics(): Promise<BtCharacteristic[]>;
}

interface BtGattServer {
  connected: boolean;
  connect(): Promise<BtGattServer>;
  disconnect(): void;
  getPrimaryServices(): Promise<BtService[]>;
}

interface BtDevice {
  id: string;
  name?: string;
  gatt?: BtGattServer;
  addEventListener?(type: string, listener: () => void): void;
  removeEventListener?(type: string, listener: () => void): void;
}

interface BtNavigator extends Navigator {
  bluetooth?: {
    requestDevice(options: {
      acceptAllDevices?: boolean;
      filters?: Array<{ namePrefix?: string; services?: string[] }>;
      optionalServices?: string[];
    }): Promise<BtDevice>;
    getDevices?(): Promise<BtDevice[]>;
  };
}

// UUIDs más comunes en impresoras térmicas BLE de 58 mm (ESC/POS, MP58C6, MPT-II, etc.)
const KNOWN_PRINTER_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000fee7-0000-1000-8000-00805f9b34fb',
  '0000ae30-0000-1000-8000-00805f9b34fb',
  '0000fff0-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '0000af30-0000-1000-8000-00805f9b34fb',
];

const LINE_WIDTH = 32; // Estándar para papel térmico 58 mm (48 mm / 384 dots)
const SAVED_PRINTER_KEY = 'shalom_bt_printer_v1';

let cachedDevice: BtDevice | null = null;
let cachedChar: BtCharacteristic | null = null;
let manualDisconnect = false;
let reconnectingPromise: Promise<BtCharacteristic | null> | null = null;

function savePrinterMeta(device: BtDevice): void {
  try {
    localStorage.setItem(
      SAVED_PRINTER_KEY,
      JSON.stringify({ id: device.id, name: device.name || 'Impresora Bluetooth' }),
    );
  } catch {
    // ignorar
  }
}

function loadPrinterMeta(): { id: string; name: string } | null {
  try {
    const raw = localStorage.getItem(SAVED_PRINTER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { id?: string; name?: string } | null;
    if (!parsed?.id) return null;
    return { id: parsed.id, name: parsed.name || 'Impresora Bluetooth' };
  } catch {
    return null;
  }
}

function clearPrinterMeta(): void {
  try {
    localStorage.removeItem(SAVED_PRINTER_KEY);
  } catch {
    // ignorar
  }
}

function handleDisconnected(): void {
  cachedChar = null;
  if (manualDisconnect || !cachedDevice) return;
  // Intentar reconexión silenciosa en segundo plano para que no se pierda el vínculo
  window.setTimeout(() => {
    if (manualDisconnect || !cachedDevice || cachedDevice.gatt?.connected) return;
    void reconnectDevice(cachedDevice, 2).catch(() => {
      // Si falla en reposo, volverá a intentar automáticamente al imprimir
    });
  }, 800);
}

function attachDeviceListeners(device: BtDevice): void {
  if (!device.addEventListener || !device.removeEventListener) return;
  device.removeEventListener('gattserverdisconnected', handleDisconnected);
  device.addEventListener('gattserverdisconnected', handleDisconnected);
}

export function isWebBluetoothSupported(): boolean {
  return typeof navigator !== 'undefined' && Boolean((navigator as BtNavigator).bluetooth);
}

export function getConnectedPrinterName(): string | null {
  if (cachedDevice?.name) return cachedDevice.name;
  const saved = loadPrinterMeta();
  return saved?.name || null;
}

export function disconnectBluetoothPrinter(): void {
  manualDisconnect = true;
  try {
    cachedDevice?.removeEventListener?.('gattserverdisconnected', handleDisconnected);
    cachedDevice?.gatt?.disconnect();
  } catch {
    // ignorar
  }
  cachedDevice = null;
  cachedChar = null;
  clearPrinterMeta();
}

async function resolveWriteCharacteristic(server: BtGattServer): Promise<BtCharacteristic> {
  const services = await server.getPrimaryServices();
  for (const service of services) {
    try {
      const chars = await service.getCharacteristics();
      const found = chars.find(
        (c) => c.properties.writeWithoutResponse || c.properties.write,
      );
      if (found) return found;
    } catch {
      // probar siguiente servicio
    }
  }
  throw new Error(
    'Se conectó, pero no se encontró un canal BLE de impresión en este dispositivo.',
  );
}

async function reconnectDevice(device: BtDevice, retries = 3): Promise<BtCharacteristic> {
  if (!device.gatt) {
    throw new Error('El dispositivo seleccionado no soporta Bluetooth BLE (GATT).');
  }

  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const server = device.gatt.connected ? device.gatt : await device.gatt.connect();
      const writeChar = await resolveWriteCharacteristic(server);
      cachedDevice = device;
      cachedChar = writeChar;
      attachDeviceListeners(device);
      savePrinterMeta(device);
      return writeChar;
    } catch (err) {
      lastErr = err;
      cachedChar = null;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 400 * attempt));
      }
    }
  }
  throw lastErr instanceof Error
    ? lastErr
    : new Error('No se pudo reconectar con la impresora.');
}

async function tryRestoreSavedPrinter(): Promise<BtCharacteristic | null> {
  if (cachedDevice?.gatt?.connected && cachedChar) return cachedChar;
  if (reconnectingPromise) return reconnectingPromise;

  reconnectingPromise = (async () => {
    try {
      if (cachedDevice?.gatt) {
        return await reconnectDevice(cachedDevice, 3);
      }

      const bt = (navigator as BtNavigator).bluetooth;
      const saved = loadPrinterMeta();
      if (bt?.getDevices && saved) {
        const devices = await bt.getDevices();
        const match =
          devices.find((d) => d.id === saved.id) ||
          devices.find((d) => saved.name && d.name === saved.name);
        if (match?.gatt) {
          return await reconnectDevice(match, 3);
        }
      }
      return null;
    } catch {
      return null;
    } finally {
      reconnectingPromise = null;
    }
  })();

  return reconnectingPromise;
}

export async function connectBluetoothPrinter(): Promise<string> {
  const bt = (navigator as BtNavigator).bluetooth;
  if (!bt) {
    throw new Error(
      'Este navegador no soporta impresión Bluetooth directa. Usa Chrome en Android o PC.',
    );
  }

  manualDisconnect = false;
  const device = await bt.requestDevice({
    acceptAllDevices: true,
    optionalServices: KNOWN_PRINTER_SERVICES,
  });

  await reconnectDevice(device, 3);
  return device.name || 'Impresora Bluetooth';
}

async function ensureCharacteristic(): Promise<BtCharacteristic> {
  manualDisconnect = false;
  if (cachedDevice?.gatt?.connected && cachedChar) {
    return cachedChar;
  }

  const restored = await tryRestoreSavedPrinter();
  if (restored) return restored;

  await connectBluetoothPrinter();
  if (!cachedChar) {
    throw new Error('No se pudo establecer la conexión con la impresora.');
  }
  return cachedChar;
}

async function writeBytesToCharacteristic(
  ch: BtCharacteristic,
  bytes: Uint8Array,
): Promise<void> {
  const chunkSize = 100; // Seguro para MTU BLE en Android
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.slice(offset, Math.min(offset + chunkSize, bytes.length));
    if (ch.properties.writeWithoutResponse && ch.writeValueWithoutResponse) {
      await ch.writeValueWithoutResponse(slice);
    } else {
      await ch.writeValue(slice);
    }
    await new Promise((r) => setTimeout(r, 20));
  }
}

async function sendRawBytes(bytes: Uint8Array): Promise<void> {
  const ch = await ensureCharacteristic();
  try {
    await writeBytesToCharacteristic(ch, bytes);
  } catch {
    // Si se cayó el enlace justo al empezar a escribir, reconecta 1 vez y reintenta
    cachedChar = null;
    const retryCh = await ensureCharacteristic();
    await writeBytesToCharacteristic(retryCh, bytes);
  }
}

// Normaliza acentos/símbolos para evitar caracteres raros en impresoras térmicas económicas
function toAscii(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/¡|¿/g, '')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[—–·]/g, '-')
    .replace(/[^\x20-\x7E]/g, '');
}

function encodeText(text: string): number[] {
  const clean = toAscii(text);
  const out: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    out.push(clean.charCodeAt(i));
  }
  return out;
}

function wrapLine(text: string, width = LINE_WIDTH): string[] {
  const clean = toAscii(text).trim();
  if (!clean) return [''];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    if (!current) {
      current = w.length > width ? w.slice(0, width) : w;
    } else if (current.length + 1 + w.length <= width) {
      current += ` ${w}`;
    } else {
      lines.push(current);
      current = w.length > width ? w.slice(0, width) : w;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function twoCols(left: string, right: string, width = LINE_WIDTH): string {
  const l = toAscii(left);
  const r = toAscii(right);
  const space = width - l.length - r.length;
  if (space >= 1) return l + ' '.repeat(space) + r;
  return `${l.slice(0, Math.max(1, width - r.length - 1))} ${r}`;
}

class EscPosBuilder {
  private buf: number[] = [];

  init() {
    this.buf.push(0x1b, 0x40); // ESC @
    return this;
  }

  align(mode: 'left' | 'center' | 'right') {
    this.buf.push(0x1b, 0x61, mode === 'center' ? 1 : mode === 'right' ? 2 : 0);
    return this;
  }

  bold(on: boolean) {
    this.buf.push(0x1b, 0x45, on ? 1 : 0);
    return this;
  }

  invert(on: boolean) {
    this.buf.push(0x1d, 0x42, on ? 1 : 0);
    return this;
  }

  size(widthMult: 1 | 2, heightMult: 1 | 2) {
    const val = ((widthMult - 1) << 4) | (heightMult - 1);
    this.buf.push(0x1d, 0x21, val);
    return this;
  }

  raw(bytes: number[] | Uint8Array) {
    for (let i = 0; i < bytes.length; i++) this.buf.push(bytes[i]);
    return this;
  }

  line(text = '') {
    this.buf.push(...encodeText(text), 0x0a);
    return this;
  }

  wrapped(text: string) {
    for (const l of wrapLine(text)) this.line(l);
    return this;
  }

  divider(char = '-') {
    this.line(char.repeat(LINE_WIDTH));
    return this;
  }

  feed(lines = 3) {
    this.buf.push(0x1b, 0x64, lines);
    return this;
  }

  build(): Uint8Array {
    return new Uint8Array(this.buf);
  }
}

async function imageToEscPosRaster(src: string, targetWidth = 192): Promise<Uint8Array | null> {
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('No se pudo cargar el logo.'));
      img.src = src;
    });

    const width = Math.ceil(targetWidth / 8) * 8; // múltiplo de 8
    const height = Math.max(8, Math.round((img.height / img.width) * width));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    const data = ctx.getImageData(0, 0, width, height).data;

    const bytesPerRow = width / 8;
    const out: number[] = [
      0x1d,
      0x76,
      0x30,
      0x00,
      bytesPerRow & 0xff,
      (bytesPerRow >> 8) & 0xff,
      height & 0xff,
      (height >> 8) & 0xff,
    ];

    for (let y = 0; y < height; y++) {
      for (let bx = 0; bx < bytesPerRow; bx++) {
        let byte = 0;
        for (let bit = 0; bit < 8; bit++) {
          const x = bx * 8 + bit;
          const idx = (y * width + x) * 4;
          const r = data[idx];
          const g = data[idx + 1];
          const b = data[idx + 2];
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          if (lum < 150) {
            byte |= 1 << (7 - bit);
          }
        }
        out.push(byte);
      }
    }
    return new Uint8Array(out);
  } catch {
    return null;
  }
}

export interface PrintTicketOptions {
  mode: 'cliente' | 'cocina';
  order: OrderFull;
  targetOrders: OrderFull[];
  locationName: string;
  staffName: string;
  includeLogo?: boolean;
}

export async function printEscPosTicket(opts: PrintTicketOptions): Promise<void> {
  const { mode, order, targetOrders, locationName, staffName, includeLogo = true } = opts;
  const b = new EscPosBuilder().init();

  if (mode === 'cocina') {
    b.align('center')
      .bold(true)
      .line('COMANDA COCINA')
      .size(2, 2)
      .line(formatFolio(order.folio))
      .size(1, 1)
      .bold(false)
      .divider('=');

    b.align('left')
      .bold(true)
      .line(
        twoCols(
          serviceLabel(order.service_type, order.table_number).toUpperCase(),
          formatTime(order.created_at),
        ),
      )
      .wrapped(`CLIENTE: ${order.customer_name}`)
      .wrapped(`SUC: ${locationName}`)
      .bold(false)
      .divider('=');

    order.items.forEach((item, idx) => {
      if (idx > 0) b.divider('-');
      const sizeTxt =
        item.size_name_snapshot && item.size_name_snapshot !== 'Único'
          ? ` (${item.size_name_snapshot})`
          : '';
      b.bold(true)
        .size(1, 2)
        .wrapped(`${item.quantity}x ${item.item_name_snapshot}${sizeTxt}`.toUpperCase())
        .size(1, 1)
        .bold(false);

      for (const p of item.presentations_snapshot) {
        b.invert(true).bold(true).wrapped(` ${p.label.toUpperCase()} `).bold(false).invert(false);
      }
      for (const m of item.modifiers_snapshot) {
        b.bold(true).wrapped(`* ${m.name.toUpperCase()}`).bold(false);
      }
      if (item.notes) {
        b.bold(true).wrapped(`NOTA: ${item.notes.toUpperCase()}`).bold(false);
      }
    });

    if (order.notes) {
      b.divider('-').bold(true).wrapped(`NOTA: ${order.notes.toUpperCase()}`).bold(false);
    }

    b.divider('=')
      .align('center')
      .bold(true)
      .line('** SIN PRECIOS - PREPARACION **')
      .bold(false)
      .feed(4);

    await sendRawBytes(b.build());
    return;
  }

  // Ticket Cliente
  b.align('center');
  if (includeLogo) {
    const raster = await imageToEscPosRaster('/logo-shalom.jpg', 184);
    if (raster) {
      b.raw(raster).line('');
    }
  }

  b.bold(true)
    .line('AGUACHILES Y MARISCOS')
    .size(2, 2)
    .line('SHALOM')
    .size(1, 1)
    .bold(false)
    .line('"Sabor del mar, en cada bocado"')
    .divider('-');

  const foliosText = targetOrders.map((o) => formatFolio(o.folio)).join(', ');
  const totalAmount = targetOrders.reduce((s, o) => s + o.total_amount, 0);
  const allItems = targetOrders.flatMap((o) => o.items);
  const allPaid = targetOrders.every((o) => o.payment_status === 'pagado');
  const mainPayment = order.payment || targetOrders.find((o) => o.payment)?.payment;

  b.align('left')
    .line(
      twoCols(
        `${targetOrders.length > 1 ? 'FOLIOS' : 'FOLIO'}: ${foliosText}`,
        formatShortDate(order.created_at),
      ),
    )
    .line(twoCols(`SUC: ${locationName}`, formatTime(order.created_at)))
    .wrapped(`CLIENTE: ${order.customer_name}`)
    .wrapped(`SERVICIO: ${serviceLabel(order.service_type, order.table_number).toUpperCase()}`)
    .wrapped(`ATIENDE: ${staffName}`)
    .divider('-')
    .bold(true)
    .line(twoCols('CANT / PRODUCTO', 'IMPORTE'))
    .bold(false);

  for (const item of allItems) {
    const sizeTxt =
      item.size_name_snapshot && item.size_name_snapshot !== 'Único'
        ? ` (${item.size_name_snapshot})`
        : '';
    const left = `${item.quantity}x ${item.item_name_snapshot}${sizeTxt}`;
    const right = formatCurrency(item.line_total);
    b.bold(true).line(twoCols(left, right)).bold(false);

    for (const p of item.presentations_snapshot) {
      b.wrapped(`  - ${p.label}`);
    }
    for (const m of item.modifiers_snapshot) {
      b.wrapped(`  - ${m.name}`);
    }
    if (item.notes) {
      b.wrapped(`  - Nota: ${item.notes}`);
    }
  }

  b.divider('=')
    .bold(true)
    .size(1, 2)
    .line(twoCols('TOTAL', formatCurrency(totalAmount)))
    .size(1, 1)
    .bold(false);

  if (allPaid && mainPayment) {
    b.line(twoCols('METODO:', paymentMethodLabel(mainPayment.method).toUpperCase()));
    if (mainPayment.method === 'efectivo' && mainPayment.cash_received !== null) {
      b.line(twoCols('RECIBE:', formatCurrency(mainPayment.cash_received)));
      b.bold(true)
        .line(twoCols('CAMBIO:', formatCurrency(mainPayment.change_given || 0)))
        .bold(false);
    }
  }

  b.divider('-')
    .align('center')
    .bold(true)
    .line('GRACIAS POR SU PREFERENCIA!')
    .bold(false)
    .line('Vuelva pronto')
    .line('Comprobante interno no fiscal')
    .feed(4);

  await sendRawBytes(b.build());
}
