export function startFakePaystack(options?: { port?: number; approveAfter?: number }): Promise<{ url: string; close: () => Promise<void> }>;
