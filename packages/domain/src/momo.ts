// Mobile money numbers. Numbers can move between networks, so the network is only a suggestion.
export const NETWORKS = [['mtn', 'MTN'], ['vod', 'Telecel'], ['atl', 'AT']] as const; // the provider's codes
export type Network = (typeof NETWORKS)[number][0];

export function momoNumber(typed: string): string | null {
  if (!/^[+\d\s()-]*$/.test(typed)) return null;
  const digits = typed.replace(/\D/g, '').replace(/^233(?=\d{9}$)/, '0').replace(/^(?=\d{9}$)/, '0');
  return /^0[25]\d{8}$/.test(digits) ? digits : null;
}

const PREFIXES: Record<Network, string[]> = { mtn: ['024', '025', '053', '054', '055', '059'], vod: ['020', '050'], atl: ['026', '027', '056', '057'] };
export const networkOf = (number: string): Network | null => NETWORKS.map(n => n[0]).find(n => PREFIXES[n].includes(number.slice(0, 3))) ?? null;
