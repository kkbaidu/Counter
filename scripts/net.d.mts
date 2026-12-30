export declare const PORTS: Record<'app' | 'api' | 'sync', [number, number]>;
export declare function startNetwork(): Promise<{
  state: { down: boolean; loseReplies: number; loseMomo: number; lost: number; uploads: number };
  cut(): void; restore(): void; close(): Promise<void>;
}>;
