export class Unreachable extends Error {}

export type Reply = { status: number; ok: boolean; data: any; retryAfter: number };

/** Same address as the page, so the sign-in cookie goes with it. */
export async function call(path: string, body?: object): Promise<Reply> {
  let res: Response;
  try {
    res = await fetch(path, body === undefined ? undefined : {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Unreachable();
  }
  // the server is there but something between is not
  if (res.status >= 502 && res.status <= 504) throw new Unreachable();
  return { status: res.status, ok: res.ok, data: await res.json().catch(() => null), retryAfter: Number(res.headers.get('x-retry-after') ?? 10) };
}

export const tooMany = (r: Reply) => `Too many tries. Wait ${r.retryAfter} seconds, then try again.`;
export const NO_NET = 'Can’t reach the server. Check your internet. Your tills keep selling.';

export type Business = { id: string; name: string };
export type Till = {
  id: string; code: string; name: string; branchName: string; status: 'new' | 'on' | 'off';
  enrolledAt: string | null; lastSaleAt: string | null; flagged: number;
};
export type Branch = { id: string; name: string; code: string };
export type Flag = {
  id: string; receiptNo: string; reason: string; item: string | null;
  soldPesewas: number | null; pricePesewas: number | null; soldClass: string | null; itsClass: string | null;
};
