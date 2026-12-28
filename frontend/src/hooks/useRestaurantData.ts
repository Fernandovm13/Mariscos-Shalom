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

export function useRestaurantData(
  session: StaffSession | null,
  activeLocationId?: string | null,
) {
  const [locations, setLocations] = useState<LocationInfo[]>([]);
  const [catalog, setCatalog] = useState<CatalogBundle | null>(null);
  const [orders, setOrders] = useState<OrderFull[]>([]);
  const [openAccounts, setOpenAccounts] = useState<OpenAccount[]>([]);
  const [kitchenOrders, setKitchenOrders] = useState<KitchenOrder[]>([]);
  const [activeCooks, setActiveCooks] = useState<number>(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const prevReadyIds = useRef<Set<string>>(new Set());
  const prevKitchenIds = useRef<Set<string>>(new Set());
  const prevOutOfStockIds = useRef<Set<string>>(new Set());
  const initializedAlerts = useRef(false);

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

        if (initializedAlerts.current) {
          const newQueued = kOrders.some(
            (o) => o.prep_status === 'en_cola' && !prevKitchenIds.current.has(o.id),
          );
          const hasChange = kOrders.some((o) => o.change_pending);
          if (newQueued) playAlert('new_order');
          else if (hasChange) playAlert('warning');
        }
        prevKitchenIds.current = new Set(kOrders.map((o) => o.id));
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

    return () => {
      void supabase?.removeChannel(channel);
    };
  }, [session, activeLocationId, refreshAll]);

  return {
    locations,
    catalog,
    orders,
    openAccounts,
    kitchenOrders,
    activeCooks,
    loading,
    error,
    refreshAll,
  };
}
