import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchActiveCooksCount,
  fetchCatalog,
  fetchKitchenOrders,
  fetchLocations,
  fetchOrders,
} from '../lib/api';
import { playAlert } from '../lib/sound';
import { supabase } from '../lib/supabase';
import type {
  CatalogBundle,
  KitchenOrder,
  LocationInfo,
  OpenAccount,
  OrderFull,
  StaffSession,
} from '../types/domain';

export interface CancelledKitchenAlert {
  id: string;
  folio: number;
  customer_name: string;
  cancel_reason: string | null;
}

export function useRestaurantData(
  session: StaffSession | null,
  activeLocationId?: string | null,
) {
  const [locations, setLocations] = useState<LocationInfo[]>([]);
  const [catalog, setCatalog] = useState<CatalogBundle | null>(null);
  const [orders, setOrders] = useState<OrderFull[]>([]);
  const [openAccounts, setOpenAccounts] = useState<OpenAccount[]>([]);
  const [kitchenOrders, setKitchenOrders] = useState<KitchenOrder[]>([]);
  const [cancelledAlerts, setCancelledAlerts] = useState<CancelledKitchenAlert[]>([]);
  const [activeCooks, setActiveCooks] = useState<number>(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const prevReadyIds = useRef<Set<string>>(new Set());
  const prevKitchenIds = useRef<Set<string>>(new Set());
  const prevKitchenOrdersRef = useRef<KitchenOrder[]>([]);
  const prevChangeKeys = useRef<Set<string>>(new Set());
  const prevOutOfStockIds = useRef<Set<string>>(new Set());
  const initializedAlerts = useRef(false);

  const dismissCancelledAlert = useCallback((orderId: string) => {
    setCancelledAlerts((prev) => prev.filter((a) => a.id !== orderId));
  }, []);

  const refreshAll = useCallback(async () => {
    if (!session || !supabase) return;
    setError(null);
    const locId =
      activeLocationId || session.user.current_location_id || session.user.default_location_id || null;

    try {
      const locsPromise = fetchLocations();
      const catPromise = fetchCatalog(locId);
      const cooksPromise = fetchActiveCooksCount(locId);

      if (session.user.role === 'cocina') {
        const [locs, cat, kOrders, cooks] = await Promise.all([
          locsPromise,
          catPromise,
          fetchKitchenOrders(session.session_token, locId),
          cooksPromise,
        ]);
        setLocations(locs);
        setCatalog(cat);
        setKitchenOrders(kOrders);
        setActiveCooks(cooks);

        const currentChangeKeys = new Set(
          kOrders
            .filter((o) => o.change_pending)
            .map((o) => `${o.id}:${o.change_summary || ''}`),
        );

        if (initializedAlerts.current) {
          const currentIds = new Set(kOrders.map((o) => o.id));
          const vanishedIds = prevKitchenOrdersRef.current
            .filter(
              (o) =>
                (o.prep_status === 'en_cola' || o.prep_status === 'en_preparacion') &&
                !currentIds.has(o.id),
            )
            .map((o) => o.id);

          let newlyCancelled = false;
          if (vanishedIds.length > 0 && supabase) {
            const { data: vanishedRows } = await supabase
              .from('orders')
              .select('id, folio, customer_name, prep_status, cancel_reason')
              .in('id', vanishedIds)
              .eq('prep_status', 'cancelado');

            if (vanishedRows && vanishedRows.length > 0) {
              newlyCancelled = true;
              setCancelledAlerts((prev) => {
                const existingIds = new Set(prev.map((a) => a.id));
                const next = [...prev];
                for (const row of vanishedRows as CancelledKitchenAlert[]) {
                  if (!existingIds.has(row.id)) {
                    next.push({
                      id: row.id,
                      folio: row.folio,
                      customer_name: row.customer_name,
                      cancel_reason: row.cancel_reason || null,
                    });
                  }
                }
                return next;
              });
            }
          }

          const newQueued = kOrders.some(
            (o) => o.prep_status === 'en_cola' && !prevKitchenIds.current.has(o.id),
          );
          const hasNewChange = [...currentChangeKeys].some((k) => !prevChangeKeys.current.has(k));
          if (newlyCancelled || hasNewChange) playAlert('warning');
          else if (newQueued) playAlert('new_order');
        }
        prevKitchenIds.current = new Set(kOrders.map((o) => o.id));
        prevKitchenOrdersRef.current = kOrders;
        prevChangeKeys.current = currentChangeKeys;
        initializedAlerts.current = true;
      } else {
        const [locs, cat, ordData, cooks] = await Promise.all([
          locsPromise,
          catPromise,
          fetchOrders(locId),
          cooksPromise,
        ]);
        setLocations(locs);
        setCatalog(cat);
        setOrders(ordData.orders);
        setOpenAccounts(ordData.openAccounts);
        setActiveCooks(cooks);

        if (initializedAlerts.current) {
          const newlyReady = ordData.orders.some(
            (o) => o.prep_status === 'listo' && !prevReadyIds.current.has(o.id),
          );
          const newlyOutOfStock = cat.ingredients.some(
            (ing) => !ing.is_available && !prevOutOfStockIds.current.has(ing.id),
          );
          if (newlyReady) playAlert('ready');
          else if (newlyOutOfStock) playAlert('warning');
        }
        prevReadyIds.current = new Set(
          ordData.orders.filter((o) => o.prep_status === 'listo').map((o) => o.id),
        );
        prevOutOfStockIds.current = new Set(
          cat.ingredients.filter((i) => !i.is_available).map((i) => i.id),
        );
        initializedAlerts.current = true;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error cargando datos.');
    }
  }, [session, activeLocationId]);

  useEffect(() => {
    if (!session || !supabase) return;
    initializedAlerts.current = false;
    setLoading(true);
    void refreshAll().finally(() => setLoading(false));

    const channel = supabase
      .channel(`shalom-realtime-${activeLocationId || 'default'}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => {
        void refreshAll();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'order_items' }, () => {
        void refreshAll();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ingredients' }, () => {
        void refreshAll();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'location_ingredients' }, () => {
        void refreshAll();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'accounts' }, () => {
        void refreshAll();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'payments' }, () => {
        void refreshAll();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'menu_presentation_options' }, () => {
        void refreshAll();
      })
      .subscribe();

    // Respaldo de refresco cada 5 s si la pestaña está visible (evita cambios perdidos por WS en móviles)
    const pollTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshAll();
      }
    }, 5000);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void refreshAll();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.clearInterval(pollTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      void supabase?.removeChannel(channel);
    };
  }, [session, activeLocationId, refreshAll]);

  return {
    locations,
    catalog,
    orders,
    openAccounts,
    kitchenOrders,
    cancelledAlerts,
    dismissCancelledAlert,
    activeCooks,
    loading,
    error,
    refreshAll,
  };
}
