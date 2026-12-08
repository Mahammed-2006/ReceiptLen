/**
 * Pure integer minor-unit money library for ReceiptLens.
 *
 * Invariants:
 * - All monetary amounts are integer minor units (e.g. cents for USD, yen for JPY).
 * - Split allocations always sum to the exact input totalMinor.
 * - Member net balances always sum to 0.
 * - Rounding remainder distribution is deterministic (largest fractional remainder,
 *   tie-broken by memberId ascending).
 */

export const ZERO_DECIMAL_CURRENCIES = new Set([
  'JPY',
  'KRW',
  'VND',
  'CLP',
  'ISK',
  'UGX',
  'RWF',
]);

export const THREE_DECIMAL_CURRENCIES = new Set([
  'BHD',
  'JOD',
  'KWD',
  'OMR',
  'TND',
]);

export function getCurrencyDecimals(currency: string): number {
  const code = currency.toUpperCase();
  if (ZERO_DECIMAL_CURRENCIES.has(code)) return 0;
  if (THREE_DECIMAL_CURRENCIES.has(code)) return 3;
  return 2;
}

export function formatMinor(amountMinor: number, currency = 'USD'): string {
  const code = currency.toUpperCase();
  const decimals = getCurrencyDecimals(code);
  const divisor = Math.pow(10, decimals);
  const value = amountMinor / divisor;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(value);
  } catch {
    return `${code} ${value.toFixed(decimals)}`;
  }
}

export function parseToMinor(input: string | number, currency = 'USD'): number {
  const decimals = getCurrencyDecimals(currency);
  const factor = Math.pow(10, decimals);
  const num = typeof input === 'number' ? input : Number(String(input).replace(/[^0-9.-]/g, ''));
  if (!Number.isFinite(num)) {
    throw new Error(`Invalid monetary value: ${input}`);
  }
  return Math.round(num * factor);
}

/**
 * Converts an amount in `fromCurrency` minor units to `toCurrency` minor units
 * using the provided FX rate (1 unit of fromCurrency = rate units of toCurrency).
 * Handles differing decimal places between currencies.
 */
export function convertFxMinor(
  amountMinor: number,
  fromCurrency: string,
  toCurrency: string,
  rate: number
): number {
  if (fromCurrency.toUpperCase() === toCurrency.toUpperCase()) {
    return amountMinor;
  }
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error(`Invalid FX rate: ${rate}`);
  }
  const fromDecimals = getCurrencyDecimals(fromCurrency);
  const toDecimals = getCurrencyDecimals(toCurrency);
  const scaleDiff = Math.pow(10, toDecimals - fromDecimals);
  return Math.round(amountMinor * rate * scaleDiff);
}

export type SplitMode =
  | 'equal'
  | 'percentage'
  | 'shares'
  | 'exact'
  | 'only_these_people';

export interface SplitParticipantInput {
  memberId: string;
  value?: number; // percentage (0-100), share weight (>0), or exact minor amount
}

export interface SplitAllocation {
  memberId: string;
  amountMinor: number;
}

/**
 * Distributes `totalMinor` proportionally according to `weights` using largest-remainder
 * integer rounding. Works for both positive totals and negative totals (refunds).
 * Tie-breaks deterministically by `memberId` ascending.
 */
export function allocateByWeights(
  totalMinor: number,
  items: { memberId: string; weight: number }[]
): SplitAllocation[] {
  if (items.length === 0) {
    throw new Error('At least one participant is required for allocation');
  }

  // Merge duplicate memberIds if any, preserving deterministic order
  const merged = new Map<string, number>();
  for (const item of items) {
    if (item.weight < 0 || !Number.isFinite(item.weight)) {
      throw new Error(`Invalid weight for member ${item.memberId}: ${item.weight}`);
    }
    merged.set(item.memberId, (merged.get(item.memberId) ?? 0) + item.weight);
  }

  const entries = Array.from(merged.entries())
    .map(([memberId, weight]) => ({ memberId, weight }))
    .sort((a, b) => a.memberId.localeCompare(b.memberId));

  const totalWeight = entries.reduce((sum, e) => sum + e.weight, 0);
  if (totalWeight <= 0) {
    throw new Error('Total weight must be greater than zero');
  }

  const sign = totalMinor < 0 ? -1 : 1;
  const absTotal = Math.abs(totalMinor);

  const exactShares = entries.map((e) => {
    const exact = (absTotal * e.weight) / totalWeight;
    const floored = Math.floor(exact);
    return {
      memberId: e.memberId,
      floored,
      remainder: exact - floored,
    };
  });

  const allocatedSum = exactShares.reduce((s, e) => s + e.floored, 0);
  let remaining = absTotal - allocatedSum;

  // Sort by remainder descending, then memberId ascending for deterministic remainder distribution
  const byRemainder = [...exactShares].sort((a, b) => {
    if (Math.abs(b.remainder - a.remainder) > 1e-12) {
      return b.remainder - a.remainder;
    }
    return a.memberId.localeCompare(b.memberId);
  });

  const bonus = new Map<string, number>();
  for (let i = 0; i < remaining; i++) {
    const target = byRemainder[i % byRemainder.length];
    bonus.set(target.memberId, (bonus.get(target.memberId) ?? 0) + 1);
  }

  return entries.map((e) => {
    const base = exactShares.find((x) => x.memberId === e.memberId)!.floored;
    const extra = bonus.get(e.memberId) ?? 0;
    const finalAbs = base + extra;
    return {
      memberId: e.memberId,
      amountMinor: finalAbs === 0 ? 0 : sign * finalAbs,
    };
  });
}

/**
 * Computes deterministic integer minor-unit allocations for a receipt or line item.
 */
export function computeSplit(
  totalMinor: number,
  mode: SplitMode,
  participants: SplitParticipantInput[]
): SplitAllocation[] {
  if (participants.length === 0) {
    throw new Error('At least one participant is required');
  }

  switch (mode) {
    case 'equal':
    case 'only_these_people': {
      return allocateByWeights(
        totalMinor,
        participants.map((p) => ({ memberId: p.memberId, weight: 1 }))
      );
    }

    case 'shares': {
      return allocateByWeights(
        totalMinor,
        participants.map((p) => ({
          memberId: p.memberId,
          weight: p.value ?? 1,
        }))
      );
    }

    case 'percentage': {
      const sumPct = participants.reduce((s, p) => s + (p.value ?? 0), 0);
      if (Math.abs(sumPct - 100) > 0.01) {
        throw new Error(`Percentages must sum to 100 (got ${sumPct})`);
      }
      return allocateByWeights(
        totalMinor,
        participants.map((p) => ({
          memberId: p.memberId,
          weight: p.value ?? 0,
        }))
      );
    }

    case 'exact': {
      const sumExact = participants.reduce((s, p) => s + Math.round(p.value ?? 0), 0);
      if (sumExact !== totalMinor) {
        throw new Error(
          `Exact split amounts (${sumExact}) must equal total (${totalMinor})`
        );
      }
      const merged = new Map<string, number>();
      for (const p of participants) {
        const amt = Math.round(p.value ?? 0);
        merged.set(p.memberId, (merged.get(p.memberId) ?? 0) + amt);
      }
      return Array.from(merged.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([memberId, amountMinor]) => ({ memberId, amountMinor }));
    }

    default: {
      const _exhaustive: never = mode;
      throw new Error(`Unsupported split mode: ${_exhaustive}`);
    }
  }
}

/**
 * Given line-item allocations per member (summing to subtotalMinor),
 * allocates `taxMinor` and `tipMinor` proportionally to each member's subtotal share,
 * plus any adjustment if `subtotal + tax + tip !== totalMinor` (within tolerance).
 * Returns total allocation per member summing to `totalMinor`.
 */
export function allocateWithProportionalTaxAndTip(
  lineItemAllocations: SplitAllocation[],
  taxMinor: number,
  tipMinor: number,
  totalMinor: number
): SplitAllocation[] {
  const byMember = new Map<string, number>();
  for (const alloc of lineItemAllocations) {
    byMember.set(alloc.memberId, (byMember.get(alloc.memberId) ?? 0) + alloc.amountMinor);
  }

  const members = Array.from(byMember.entries())
    .map(([memberId, subtotalShare]) => ({ memberId, subtotalShare }))
    .sort((a, b) => a.memberId.localeCompare(b.memberId));

  if (members.length === 0) {
    throw new Error('No line item allocations provided');
  }

  const subtotalSum = members.reduce((s, m) => s + m.subtotalShare, 0);
  const weights =
    subtotalSum !== 0
      ? members.map((m) => ({ memberId: m.memberId, weight: Math.abs(m.subtotalShare) }))
      : members.map((m) => ({ memberId: m.memberId, weight: 1 }));

  const taxAlloc = taxMinor !== 0 ? allocateByWeights(taxMinor, weights) : [];
  const tipAlloc = tipMinor !== 0 ? allocateByWeights(tipMinor, weights) : [];

  const taxMap = new Map(taxAlloc.map((a) => [a.memberId, a.amountMinor]));
  const tipMap = new Map(tipAlloc.map((a) => [a.memberId, a.amountMinor]));

  const combined = members.map((m) => ({
    memberId: m.memberId,
    amountMinor:
      m.subtotalShare + (taxMap.get(m.memberId) ?? 0) + (tipMap.get(m.memberId) ?? 0),
  }));

  // Reconcile any minor rounding/tolerance gap against totalMinor
  const currentSum = combined.reduce((s, c) => s + c.amountMinor, 0);
  const diff = totalMinor - currentSum;
  if (diff !== 0) {
    const diffAlloc = allocateByWeights(diff, weights);
    const diffMap = new Map(diffAlloc.map((a) => [a.memberId, a.amountMinor]));
    return combined.map((c) => ({
      memberId: c.memberId,
      amountMinor: c.amountMinor + (diffMap.get(c.memberId) ?? 0),
    }));
  }

  return combined;
}

export interface ReceiptLedgerEntry {
  paidByMemberId: string;
  totalBaseMinor: number;
  allocations: SplitAllocation[];
}

export interface MemberBalance {
  memberId: string;
  paidMinor: number;
  owedMinor: number;
  netBalanceMinor: number; // positive = owed money (creditor), negative = owes money (debtor)
}

export interface SettlementTransfer {
  fromMemberId: string;
  toMemberId: string;
  amountMinor: number;
}

/**
 * Computes net balance per member across all receipts and produces a minimal-transactions
 * greedy settlement (largest creditor matched with largest debtor).
 *
 * Invariant: sum(balances.map(b => b.netBalanceMinor)) === 0
 */
export function computeSettlement(
  memberIds: string[],
  entries: ReceiptLedgerEntry[]
): {
  balances: MemberBalance[];
  transfers: SettlementTransfer[];
} {
  const paid = new Map<string, number>();
  const owed = new Map<string, number>();

  for (const id of memberIds) {
    paid.set(id, 0);
    owed.set(id, 0);
  }

  for (const entry of entries) {
    paid.set(
      entry.paidByMemberId,
      (paid.get(entry.paidByMemberId) ?? 0) + entry.totalBaseMinor
    );
    for (const alloc of entry.allocations) {
      owed.set(alloc.memberId, (owed.get(alloc.memberId) ?? 0) + alloc.amountMinor);
    }
  }

  const allIds = Array.from(
    new Set([...memberIds, ...Array.from(paid.keys()), ...Array.from(owed.keys())])
  ).sort();

  const balances: MemberBalance[] = allIds.map((memberId) => {
    const p = paid.get(memberId) ?? 0;
    const o = owed.get(memberId) ?? 0;
    return {
      memberId,
      paidMinor: p,
      owedMinor: o,
      netBalanceMinor: p - o,
    };
  });

  const netSum = balances.reduce((s, b) => s + b.netBalanceMinor, 0);
  if (netSum !== 0) {
    throw new Error(
      `Settlement invariant violated: net balances sum to ${netSum} instead of 0`
    );
  }

  const creditors = balances
    .filter((b) => b.netBalanceMinor > 0)
    .map((b) => ({ memberId: b.memberId, balance: b.netBalanceMinor }));

  const debtors = balances
    .filter((b) => b.netBalanceMinor < 0)
    .map((b) => ({ memberId: b.memberId, balance: Math.abs(b.netBalanceMinor) }));

  const transfers: SettlementTransfer[] = [];

  while (creditors.length > 0 && debtors.length > 0) {
    creditors.sort((a, b) =>
      b.balance !== a.balance ? b.balance - a.balance : a.memberId.localeCompare(b.memberId)
    );
    debtors.sort((a, b) =>
      b.balance !== a.balance ? b.balance - a.balance : a.memberId.localeCompare(b.memberId)
    );

    const creditor = creditors[0];
    const debtor = debtors[0];
    const transfer = Math.min(creditor.balance, debtor.balance);

    if (transfer > 0) {
      transfers.push({
        fromMemberId: debtor.memberId,
        toMemberId: creditor.memberId,
        amountMinor: transfer,
      });
    }

    creditor.balance -= transfer;
    debtor.balance -= transfer;

    if (creditor.balance === 0) creditors.shift();
    if (debtor.balance === 0) debtors.shift();
  }

  return { balances, transfers };
}
