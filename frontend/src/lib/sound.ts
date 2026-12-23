let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  return audioCtx;
}

/**
 * Desbloquea audio en iOS Safari / Android Chrome tras un toque del usuario.
 */
export async function unlockAudio(): Promise<void> {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    await ctx.resume().catch(() => undefined);
  }
}

/**
 * Reproduce un aviso sonoro corto y vibra si el dispositivo lo soporta (Android).
 */
export function playAlert(kind: 'ready' | 'warning' | 'new_order' = 'ready'): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    navigator.vibrate(kind === 'warning' ? [180, 90, 180] : [120, 60, 120]);
  }

  const ctx = getAudioContext();
  if (!ctx || ctx.state !== 'running') return;

  const now = ctx.currentTime;
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();

  oscillator.type = kind === 'warning' ? 'square' : 'sine';
  const freq = kind === 'ready' ? 880 : kind === 'warning' ? 440 : 660;
  oscillator.frequency.setValueAtTime(freq, now);
  if (kind === 'ready') {
    oscillator.frequency.setValueAtTime(1174, now + 0.12);
  }

  gain.gain.setValueAtTime(0.001, now);
  gain.gain.exponentialRampToValueAtTime(0.18, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);

  oscillator.connect(gain);
  gain.connect(ctx.destination);
  oscillator.start(now);
  oscillator.stop(now + 0.32);
}
