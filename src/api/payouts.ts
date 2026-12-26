/**
 * Records of prizes that have been paid: one per player per season, for everything they won. A prize is either
 * credited to the player's dues balance, or marked as paid by hand. A credit whose ledger entry was later removed
 * no longer counts as paid.
 */
import type { DuesEntry } from '../model/types.js';
import { DUES_PK, prefixes } from '../model/keys.js';
import { query, strip } from './db.js';

export interface Payout {
  playerId: string;
  amountCents: number;
  /** The Daily fantasy part of it, shown on the public standings. */
  dailyCents: number;
  how: 'credit' | 'manual';
  entryId?: string;
  paidAt: string;
  paidBy: string;
}

export async function payoutsFor(seasonId: string): Promise<Payout[]> {
  const records = (await query<Payout>(`SEASON#${seasonId}`, { prefix: prefixes.payouts })).map((p) => strip(p) as unknown as Payout);
  if (!records.some((p) => p.how === 'credit')) return records;
  const ledger = new Set((await query<DuesEntry>(DUES_PK)).map((e) => e.movedFrom?.entryId ?? e.id));
  return records.filter((p) => p.how !== 'credit' || ledger.has(p.entryId!));
}
