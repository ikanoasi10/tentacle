export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export const flush = (): Promise<void> => sleep(0);
