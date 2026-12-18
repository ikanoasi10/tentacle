import { scheduleTimeout } from "./core/schedule";
import { vi } from "vitest";

export const sleep = (ms: number): Promise<void> =>
  new Promise<void>((r) => scheduleTimeout(() => r(), ms));

export const flush = (): Promise<void> => sleep(0);

export const hex64 = (ch: string): string => {
  if (!/^[0-9a-fA-F]$/.test(ch)) throw new Error(`hex64 needs one hex digit, got: ${ch}`);
  return ch.repeat(64);
};

export function useFakeTimers(): void {
  vi.useFakeTimers();
}

export function useRealTimers(): void {
  vi.useRealTimers();
}
