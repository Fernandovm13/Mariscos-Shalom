import { useEffect, useRef } from 'react';

type BackHandler = () => boolean;

interface HandlerEntry {
  id: number;
  handler: BackHandler;
}

const stack: HandlerEntry[] = [];
let nextId = 1;
let installed = false;
let allowNextExit = false;

function handlePopState() {
  if (allowNextExit) {
    allowNextExit = false;
    return;
  }

  // Re-empuja el estado centinela para impedir salir accidentalmente del sitio/PWA
  try {
    window.history.pushState({ shalomGuard: true }, '', window.location.href);
  } catch {
    // ignorar si el navegador restringe pushState
  }

  // Ejecuta el manejador más reciente (LIFO) que consuma el evento
  for (let i = stack.length - 1; i >= 0; i--) {
    const consumed = stack[i].handler();
    if (consumed) return;
  }
}

export function installBackGuard(): () => void {
  if (typeof window === 'undefined') return () => {};
  if (installed) return () => {};
  installed = true;

  try {
    if (!window.history.state || !window.history.state.shalomGuard) {
      window.history.pushState({ shalomGuard: true }, '', window.location.href);
    }
  } catch {
    // ignorar
  }

  window.addEventListener('popstate', handlePopState);
  return () => {
    window.removeEventListener('popstate', handlePopState);
    installed = false;
  };
}

export function useBackHandler(handler: BackHandler, enabled = true): void {
  const ref = useRef<BackHandler>(handler);
  ref.current = handler;

  useEffect(() => {
    if (!enabled) return;
    const entry: HandlerEntry = {
      id: nextId++,
      handler: () => ref.current(),
    };
    stack.push(entry);
    return () => {
      const idx = stack.findIndex((e) => e.id === entry.id);
      if (idx !== -1) stack.splice(idx, 1);
    };
  }, [enabled]);
}
