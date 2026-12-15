import { vi } from "vitest";

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export const flush = (): Promise<void> => sleep(0);

export const hex64 = (ch: string): string => ch.repeat(64);

export function useFakeTimers(): void {
  vi.useFakeTimers();
}

export function useRealTimers(): void {
  vi.useRealTimers();
}

export async function advanceTimers(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}
