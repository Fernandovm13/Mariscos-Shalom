import { useState } from 'react';
import { Plus, Save, Trash2, X } from 'lucide-react';
import {
  adminAddIngredientRpc,
  adminAddMenuItemRpc,
  adminAddModifierRpc,
  adminAddPresentationOptionRpc,
  adminAddSizeRpc,
  adminDeletePresentationOptionRpc,
  adminToggleMenuItemRpc,
  adminTogglePresentationOptionRpc,
  adminUpdateSizePriceRpc,
} from '../lib/api';
import { formatCurrency } from '../lib/format';
import type { CatalogBundle } from '../types/domain';

interface MenuAdminModalProps {
  sessionToken: string;
  catalog: CatalogBundle;
  onChanged: () => Promise<void>;
  onClose: () => void;
}

export function MenuAdminModal({
  sessionToken,
  catalog,
  onChanged,
  onClose,
}: MenuAdminModalProps) {
  const [tab, setTab] = useState<'platillos' | 'aguas' | 'modificadores' | 'ingredientes'>('platillos');
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // Nuevo platillo
  const [newName, setNewName] = useState('');
  const [newCatId, setNewCatId] = useState(catalog.categories[0]?.id || '');
  const [newSizeName, setNewSizeName] = useState('Único');
  const [newPrice, setNewPrice] = useState('0');
  const [newMixed, setNewMixed] = useState(false);

  // Nuevo tamaño por platillo
  const [sizeItemTarget, setSizeItemTarget] = useState<string | null>(null);
  const [extraSizeName, setExtraSizeName] = useState('');
  const [extraSizePrice, setExtraSizePrice] = useState('0');

  // Modificadores, ingredientes y aguas frescas
  const [newModifier, setNewModifier] = useState('');
  const [newIngredient, setNewIngredient] = useState('');
  const [newFlavor, setNewFlavor] = useState('');

  const aguasItem = catalog.items.find((i) => {
    const n = i.name.toLowerCase();
    return n.includes('agua fresca') || n.includes('aguas frescas') || (n.includes('agua') && !n.includes('aguachile'));
  });
  const aguasGroup =
    aguasItem?.presentation_groups.find((g) => g.name.toLowerCase().includes('sabor')) ||
    aguasItem?.presentation_groups[0] ||
    null;

  async function runAction(fn: () => Promise<void>, okMessage: string) {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await fn();
      await onChanged();
      setMsg(okMessage);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Error al guardar.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white rounded-3xl shadow-2xl w-full max-w-3xl max-h-[92dvh] flex flex-col overflow-hidden">
        <div className="shrink-0 bg-shalom-obsidian text-white px-5 py-4 flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold">Administrar menú</h2>
            <p className="text-xs text-shalom-cyan">
              Los cambios de precio no alteran pedidos anteriores
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="shrink-0 px-5 pt-3 flex flex-wrap gap-2 border-b border-slate-200 bg-shalom-surface">
          {(
            [
              ['platillos', 'Platillos y precios'],
              ['aguas', 'Aguas frescas'],
              ['modificadores', 'Modificadores'],
              ['ingredientes', 'Ingredientes'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`shrink-0 px-4 py-2.5 text-sm font-semibold rounded-t-xl border-b-2 transition ${
                tab === id
                  ? 'border-shalom-cyan text-shalom-obsidian bg-white'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {err && (
            <div className="rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm px-3 py-2 font-medium">
              {err}
            </div>
          )}
          {msg && (
            <div className="rounded-xl bg-shalom-lime-soft border border-shalom-lime/50 text-emerald-900 text-sm px-3 py-2 font-medium">
              {msg}
            </div>
          )}

          {tab === 'platillos' && (
            <div className="space-y-5">
              {/* Formulario nuevo platillo */}
              <div className="rounded-2xl bg-shalom-surface border border-slate-200 p-4 space-y-3">
                <h3 className="text-sm font-bold text-shalom-obsidian">Agregar nuevo platillo</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Nombre del platillo"
                    className="h-11 rounded-xl border border-slate-300 px-3 text-sm bg-white"
                  />
                  <select
                    value={newCatId}
                    onChange={(e) => setNewCatId(e.target.value)}
                    className="h-11 rounded-xl border border-slate-300 px-3 text-sm bg-white"
                  >
                    {catalog.categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <input
                    value={newSizeName}
                    onChange={(e) => setNewSizeName(e.target.value)}
                    placeholder="Tamaño (ej. Único, Grande)"
                    className="h-11 rounded-xl border border-slate-300 px-3 text-sm bg-white"
                  />
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={newPrice}
                    onChange={(e) => setNewPrice(e.target.value)}
                    placeholder="Precio $"
                    className="h-11 rounded-xl border border-slate-300 px-3 text-sm bg-white"
                  />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <label className="flex items-center gap-2 text-sm text-slate-700 font-medium">
                    <input
                      type="checkbox"
                      checked={newMixed}
                      onChange={(e) => setNewMixed(e.target.checked)}
                      className="w-4 h-4 rounded"
                    />
                    Es platillo mixto (alerta si falta 1 ingrediente)
                  </label>
                  <button
                    type="button"
                    disabled={busy || !newName.trim() || !newCatId}
                    onClick={() =>
                      void runAction(async () => {
                        await adminAddMenuItemRpc({
                          sessionToken,
                          categoryId: newCatId,
                          name: newName,
                          sizeName: newSizeName || 'Único',
                          price: Number(newPrice) || 0,
                          isMixed: newMixed,
                        });
                        setNewName('');
                        setNewPrice('0');
                        setNewMixed(false);
                      }, 'Platillo agregado.')
                    }
                    className="h-11 px-4 rounded-xl bg-shalom-obsidian hover:bg-shalom-deep disabled:bg-slate-300 text-white text-sm font-semibold flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" />
                    Agregar
                  </button>
                </div>
              </div>

              {/* Lista de platillos y precios */}
              <div className="space-y-3">
                {catalog.items.map((item) => (
                  <div
                    key={item.id}
                    className={`rounded-2xl border p-4 space-y-3 ${
                      item.is_active ? 'bg-white border-slate-200' : 'bg-slate-100 border-slate-300 opacity-75'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="font-bold text-slate-900">
                          {item.name}{' '}
                          {item.is_mixed && (
                            <span className="text-[11px] bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full font-semibold ml-1">
                              Mixto
                            </span>
                          )}
                        </p>
                        <p className="text-xs text-slate-500">
                          {catalog.categories.find((c) => c.id === item.category_id)?.name}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void runAction(
                            () => adminToggleMenuItemRpc(sessionToken, item.id, !item.is_active),
                            item.is_active ? 'Platillo desactivado.' : 'Platillo activado.',
                          )
                        }
                        className={`h-9 px-3 rounded-xl text-xs font-semibold border ${
                          item.is_active
                            ? 'border-red-200 text-red-700 bg-red-50 hover:bg-red-100'
                            : 'border-emerald-200 text-emerald-700 bg-emerald-50 hover:bg-emerald-100'
                        }`}
                      >
                        {item.is_active ? 'Desactivar' : 'Activar'}
                      </button>
                    </div>

                    <div className="space-y-2">
                      {item.sizes.map((size) => {
                        const draft = priceDrafts[size.id] ?? String(size.price);
                        return (
                          <div key={size.id} className="flex items-center gap-2">
                            <span className="flex-1 text-sm font-medium text-slate-700">
                              {size.name}
                              <span className="ml-2 text-xs text-slate-400">
                                ({formatCurrency(size.price)})
                              </span>
                            </span>
                            <input
                              type="number"
                              min="0"
                              step="1"
                              value={draft}
                              onChange={(e) =>
                                setPriceDrafts((prev) => ({ ...prev, [size.id]: e.target.value }))
                              }
                              className="w-28 h-10 rounded-xl border border-slate-300 px-3 text-sm font-semibold text-right"
                            />
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void runAction(
                                  () =>
                                    adminUpdateSizePriceRpc(
                                      sessionToken,
                                      size.id,
                                      Number(draft) || 0,
                                      size.is_active,
                                    ),
                                  `Precio actualizado para ${item.name} (${size.name}).`,
                                )
                              }
                              className="h-10 px-3 rounded-xl bg-shalom-cyan hover:bg-shalom-cyan-dark text-white text-xs font-bold flex items-center gap-1"
                            >
                              <Save className="w-3.5 h-3.5" />
                              Guardar
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    {sizeItemTarget === item.id ? (
                      <div className="flex items-center gap-2 pt-1">
                        <input
                          value={extraSizeName}
                          onChange={(e) => setExtraSizeName(e.target.value)}
                          placeholder="Nuevo tamaño"
                          className="flex-1 h-10 rounded-xl border border-slate-300 px-3 text-sm"
                        />
                        <input
                          type="number"
                          min="0"
                          value={extraSizePrice}
                          onChange={(e) => setExtraSizePrice(e.target.value)}
                          placeholder="$"
                          className="w-24 h-10 rounded-xl border border-slate-300 px-3 text-sm"
                        />
                        <button
                          type="button"
                          disabled={busy || !extraSizeName.trim()}
                          onClick={() =>
                            void runAction(async () => {
                              await adminAddSizeRpc(
                                sessionToken,
                                item.id,
                                extraSizeName,
                                Number(extraSizePrice) || 0,
                              );
                              setSizeItemTarget(null);
                              setExtraSizeName('');
                              setExtraSizePrice('0');
                            }, 'Tamaño agregado.')
                          }
                          className="h-10 px-3 rounded-xl bg-shalom-obsidian text-white text-xs font-bold"
                        >
                          Crear
                        </button>
                        <button
                          type="button"
                          onClick={() => setSizeItemTarget(null)}
                          className="h-10 px-2 text-xs text-slate-500"
                        >
                          Cancelar
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setSizeItemTarget(item.id)}
                        className="text-xs font-semibold text-shalom-cyan-dark hover:underline"
                      >
                        + Agregar tamaño
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'aguas' && (
            <div className="space-y-4">
              {!aguasGroup ? (
                <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-sm text-amber-900">
                  No se encontró el grupo de sabores para <strong>Agua fresca</strong> en el menú.
                </div>
              ) : (
                <>
                  <p className="text-xs text-slate-600">
                    Marca una agua como <strong>Agotada</strong> para bloquearla hoy sin borrarla, o usa el botón de basura para quitarla de la lista.
                  </p>
                  <div className="flex gap-2">
                    <input
                      value={newFlavor}
                      onChange={(e) => setNewFlavor(e.target.value)}
                      placeholder="Nuevo sabor (ej. Horchata, Jamaica, Piña)"
                      className="flex-1 h-11 rounded-xl border border-slate-300 px-3 text-sm"
                    />
                    <button
                      type="button"
                      disabled={busy || !newFlavor.trim()}
                      onClick={() =>
                        void runAction(async () => {
                          await adminAddPresentationOptionRpc(
                            sessionToken,
                            aguasGroup.id,
                            newFlavor,
                          );
                          setNewFlavor('');
                        }, 'Sabor agregado a Aguas frescas.')
                      }
                      className="h-11 px-4 rounded-xl bg-shalom-obsidian hover:bg-shalom-deep disabled:bg-slate-300 text-white text-sm font-semibold flex items-center gap-1"
                    >
                      <Plus className="w-4 h-4" />
                      Agregar
                    </button>
                  </div>

                  {aguasGroup.options.length === 0 ? (
                    <p className="text-sm text-slate-500 bg-slate-50 rounded-xl p-4 text-center">
                      No hay sabores registrados.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {aguasGroup.options.map((opt) => (
                        <div
                          key={opt.id}
                          className={`px-4 py-3 rounded-2xl border flex items-center justify-between gap-2 ${
                            opt.is_active
                              ? 'bg-white border-slate-200'
                              : 'bg-red-50 border-red-300'
                          }`}
                        >
                          <span
                            className={`font-bold ${
                              opt.is_active ? 'text-shalom-obsidian' : 'text-red-900 line-through'
                            }`}
                          >
                            {opt.label}
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void runAction(
                                  () =>
                                    adminTogglePresentationOptionRpc(
                                      sessionToken,
                                      opt.id,
                                      !opt.is_active,
                                    ),
                                  opt.is_active
                                    ? `${opt.label} marcada como agotada.`
                                    : `${opt.label} reactivada.`,
                                )
                              }
                              className={`h-9 px-3 rounded-xl text-xs font-bold border transition ${
                                opt.is_active
                                  ? 'bg-shalom-lime-soft border-shalom-lime/60 text-emerald-900 hover:bg-amber-50 hover:border-amber-300'
                                  : 'bg-red-600 border-red-600 text-white hover:bg-emerald-600 hover:border-emerald-600'
                              }`}
                            >
                              {opt.is_active ? 'Disponible' : 'Agotada'}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void runAction(
                                  () => adminDeletePresentationOptionRpc(sessionToken, opt.id),
                                  `${opt.label} eliminada.`,
                                )
                              }
                              className="w-9 h-9 rounded-xl bg-white border border-slate-200 hover:border-red-300 text-red-600 flex items-center justify-center"
                              title="Quitar sabor"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {tab === 'modificadores' && (
            <div className="space-y-4">
              <div className="flex gap-2">
                <input
                  value={newModifier}
                  onChange={(e) => setNewModifier(e.target.value)}
                  placeholder="Ej. Extra limón, Sin aguacate"
                  className="flex-1 h-11 rounded-xl border border-slate-300 px-3 text-sm"
                />
                <button
                  type="button"
                  disabled={busy || !newModifier.trim()}
                  onClick={() =>
                    void runAction(async () => {
                      await adminAddModifierRpc(sessionToken, newModifier);
                      setNewModifier('');
                    }, 'Modificador agregado.')
                  }
                  className="h-11 px-4 rounded-xl bg-shalom-obsidian text-white text-sm font-semibold"
                >
                  + Agregar
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {catalog.modifiers.map((m) => (
                  <span
                    key={m.id}
                    className="px-3.5 py-2 rounded-xl bg-shalom-amber-soft border border-amber-300 text-shalom-obsidian text-sm font-semibold"
                  >
                    {m.name}
                  </span>
                ))}
              </div>
            </div>
          )}

          {tab === 'ingredientes' && (
            <div className="space-y-4">
              <div className="flex gap-2">
                <input
                  value={newIngredient}
                  onChange={(e) => setNewIngredient(e.target.value)}
                  placeholder="Ej. Ostión, Aguacate"
                  className="flex-1 h-11 rounded-xl border border-slate-300 px-3 text-sm"
                />
                <button
                  type="button"
                  disabled={busy || !newIngredient.trim()}
                  onClick={() =>
                    void runAction(async () => {
                      await adminAddIngredientRpc(sessionToken, newIngredient);
                      setNewIngredient('');
                    }, 'Ingrediente agregado.')
                  }
                  className="h-11 px-4 rounded-xl bg-shalom-obsidian text-white text-sm font-semibold"
                >
                  + Agregar
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {catalog.ingredients.map((i) => (
                  <div
                    key={i.id}
                    className="px-4 py-3 rounded-xl border border-slate-200 flex items-center justify-between"
                  >
                    <span className="font-semibold text-slate-900">{i.name}</span>
                    <span
                      className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                        i.is_available
                          ? 'bg-shalom-lime-soft text-emerald-800'
                          : 'bg-red-100 text-red-700'
                      }`}
                    >
                      {i.is_available ? 'Disponible' : 'Agotado'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
