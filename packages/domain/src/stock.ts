// Stock is what the movements add up to, counted in single pieces.
export type StockStatus = 'uncounted' | 'out' | 'low' | 'ok';

/** `counted`: a delivery or count has ever said what is there; without one the sum means nothing. */
export const stockStatus = (have: number, lowAt: number, counted: boolean): StockStatus =>
  !counted ? 'uncounted' : have <= 0 ? 'out' : have <= lowAt ? 'low' : 'ok';

export const WRITE_OFF_REASONS = ['Damaged', 'Expired', 'Used in the shop', 'Missing'] as const;
export const RETURN_REASONS = ['Wrong item', 'Damaged', 'Expired', 'Changed mind'] as const;
