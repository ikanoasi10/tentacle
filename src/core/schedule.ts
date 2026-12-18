export function scheduleTimeout(fn: () => void, ms: number): number {
  return globalThis.setTimeout(fn, ms);
}

export function scheduleInterval(fn: () => void, ms: number): number {
  return globalThis.setInterval(fn, ms);
}

export function cancelTimeout(id: number | null | undefined): void {
  globalThis.clearTimeout(id ?? undefined);
}

export function cancelInterval(id: number | null | undefined): void {
  globalThis.clearInterval(id ?? undefined);
}
