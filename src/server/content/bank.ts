import type { Pt, Tier } from '../../shared/types';
import data from './bank.json';

/** A curated house cue. `pt` is the target hex projected onto the field. */
export type BankCue = { id: string; text: string; hex: string; pt: Pt; tier: Tier };

/** House cues, grouped by tier; within a tier the order is the rotation order. */
export const bank: BankCue[] = data as BankCue[];
