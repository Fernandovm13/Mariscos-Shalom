import { useEffect, useRef } from 'react';

type BackHandler = () => boolean;

interface HandlerEntry {
  id: number;
  handler: BackHandler;
}

const stack: HandlerEntry[] = [];
let nextId = 1;
let installed = false;
let userInteracted = false;

function pushSentinel(count = 1) {
  try {
    for (let i = 0; i < count; i++) {
      window.history.pushState({ shalomGuard: true, ts: Date.now(), i }, '', window.location.href);
    }
  } catch {
    // ignorar si el navegador restringe pushState
  }
}

function handleUserGesture() {
  if (userInteracted) return;
  userInteracted = true;
  // Chrome/Android respeta mucho más las entradas creadas tras una interacción real del usuario
  pushSentinel(2);
}

function handlePopState() {
  // Re-empuja inmediatamente para que ni un doble toque en "Atrás" saque al usuario
  pushSentinel(2);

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

  // Buffer inicial de 2 estados centinela
  pushSentinel(2);

  window.addEventListener('popstate', handlePopState);
  window.addEventListener('pointerdown', handleUserGesture, { passive: true, once: true });
  window.addEventListener('keydown', handleUserGesture, { passive: true, once: true });

  return () => {
    window.removeEventListener('popstate', handlePopState);
    window.removeEventListener('pointerdown', handleUserGesture);
    window.removeEventListener('keydown', handleUserGesture);
    installed = false;
    userInteracted = false;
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
