import { describe, it, expect } from 'vitest';
import {
  formatMinor,
  parseToMinor,
  convertFxMinor,
  allocateByWeights,
  computeSplit,
  allocateWithProportionalTaxAndTip,
  computeSettlement,
} from '../index';

describe('money library', () => {
  describe('formatting and parsing', () => {
    it('formats and parses 2-decimal and 0-decimal currencies', () => {
      expect(formatMinor(1234, 'USD')).toBe('$12.34');
      expect(formatMinor(-500, 'USD')).toBe('-$5.00');
      expect(formatMinor(1500, 'JPY')).toBe('¥1,500');
      expect(parseToMinor('42.50', 'USD')).toBe(4250);
      expect(parseToMinor(1500, 'JPY')).toBe(1500);
    });
  });

  describe('FX conversion', () => {
    it('converts foreign currency to base minor units', () => {
      expect(convertFxMinor(10000, 'EUR', 'USD', 1.1)).toBe(11000);
      expect(convertFxMinor(10000, 'USD', 'USD', 1)).toBe(10000);
    });

    it('handles differing decimal places (JPY to USD)', () => {
      // 1000 JPY at 0.0067 USD/JPY = $6.70 = 670 cents
      expect(convertFxMinor(1000, 'JPY', 'USD', 0.0067)).toBe(670);
    });

    it('throws on invalid FX rate', () => {
      expect(() => convertFxMinor(1000, 'EUR', 'USD', 0)).toThrow();
      expect(() => convertFxMinor(1000, 'EUR', 'USD', -1.2)).toThrow();
    });
  });

  describe('rounding and splitting', () => {
    it('distributes remainder deterministically for equal splits', () => {
      const alloc = computeSplit(1000, 'equal', [
        { memberId: 'm_c' },
        { memberId: 'm_a' },
        { memberId: 'm_b' },
      ]);
      // 1000 / 3 = 333 remainder 1 -> m_a gets 334 (tie-broken by memberId ascending)
      expect(alloc).toEqual([
        { memberId: 'm_a', amountMinor: 334 },
        { memberId: 'm_b', amountMinor: 333 },
        { memberId: 'm_c', amountMinor: 333 },
      ]);
      expect(alloc.reduce((s, a) => s + a.amountMinor, 0)).toBe(1000);
    });

    it('handles negative totals (refunds) deterministically', () => {
      const alloc = computeSplit(-1000, 'equal', [
        { memberId: 'a' },
        { memberId: 'b' },
        { memberId: 'c' },
      ]);
      expect(alloc.reduce((s, a) => s + a.amountMinor, 0)).toBe(-1000);
      expect(alloc).toEqual([
        { memberId: 'a', amountMinor: -334 },
        { memberId: 'b', amountMinor: -333 },
        { memberId: 'c', amountMinor: -333 },
      ]);
    });

    it('supports percentage, shares, exact, and only_these_people modes', () => {
      const pct = computeSplit(1000, 'percentage', [
        { memberId: 'a', value: 70 },
        { memberId: 'b', value: 30 },
      ]);
      expect(pct).toEqual([
        { memberId: 'a', amountMinor: 700 },
        { memberId: 'b', amountMinor: 300 },
      ]);

      const shares = computeSplit(1000, 'shares', [
        { memberId: 'a', value: 3 },
        { memberId: 'b', value: 1 },
      ]);
      expect(shares).toEqual([
        { memberId: 'a', amountMinor: 750 },
        { memberId: 'b', amountMinor: 250 },
      ]);

      const exact = computeSplit(1000, 'exact', [
        { memberId: 'a', value: 650 },
        { memberId: 'b', value: 350 },
      ]);
      expect(exact).toEqual([
        { memberId: 'a', amountMinor: 650 },
        { memberId: 'b', amountMinor: 350 },
      ]);

      expect(() =>
        computeSplit(1000, 'exact', [
          { memberId: 'a', value: 600 },
          { memberId: 'b', value: 350 },
        ])
      ).toThrow();
    });

    it('allocates tax and tip proportionally to line-item shares', () => {
      // Subtotal = 3000 (A had 2000, B had 1000). Tax = 300, Tip = 600, Total = 3900
      const result = allocateWithProportionalTaxAndTip(
        [
          { memberId: 'a', amountMinor: 2000 },
          { memberId: 'b', amountMinor: 1000 },
        ],
        300,
        600,
        3900
      );
      expect(result).toEqual([
        { memberId: 'a', amountMinor: 2600 },
        { memberId: 'b', amountMinor: 1300 },
      ]);
      expect(result.reduce((s, r) => s + r.amountMinor, 0)).toBe(3900);
    });

    it('distributes odd tax/tip remainders cleanly to exact total', () => {
      const result = allocateWithProportionalTaxAndTip(
        [
          { memberId: 'a', amountMinor: 1000 },
          { memberId: 'b', amountMinor: 1000 },
          { memberId: 'c', amountMinor: 1000 },
        ],
        100,
        200,
        3300
      );
      expect(result.reduce((s, r) => s + r.amountMinor, 0)).toBe(3300);
    });
  });

  describe('settlement algorithm', () => {
    it('maintains zero-sum balance invariant and minimizes transactions', () => {
      const { balances, transfers } = computeSettlement(
        ['asha', 'ravi', 'maya'],
        [
          {
            paidByMemberId: 'asha',
            totalBaseMinor: 9000,
            allocations: [
              { memberId: 'asha', amountMinor: 3000 },
              { memberId: 'ravi', amountMinor: 3000 },
              { memberId: 'maya', amountMinor: 3000 },
            ],
          },
          {
            paidByMemberId: 'ravi',
            totalBaseMinor: 3000,
            allocations: [
              { memberId: 'asha', amountMinor: 1000 },
              { memberId: 'ravi', amountMinor: 1000 },
              { memberId: 'maya', amountMinor: 1000 },
            ],
          },
        ]
      );

      // Asha paid 9000, owes 4000 -> +5000
      // Ravi paid 3000, owes 4000 -> -1000
      // Maya paid 0, owes 4000 -> -4000
      const sumBalances = balances.reduce((s, b) => s + b.netBalanceMinor, 0);
      expect(sumBalances).toBe(0);

      expect(transfers).toEqual([
        { fromMemberId: 'maya', toMemberId: 'asha', amountMinor: 4000 },
        { fromMemberId: 'ravi', toMemberId: 'asha', amountMinor: 1000 },
      ]);
    });

    it('handles multi-creditor multi-debtor greedy matching', () => {
      const { balances, transfers } = computeSettlement(
        ['a', 'b', 'c', 'd'],
        [
          {
            paidByMemberId: 'a',
            totalBaseMinor: 10000,
            allocations: allocateByWeights(10000, [
              { memberId: 'a', weight: 1 },
              { memberId: 'b', weight: 1 },
              { memberId: 'c', weight: 1 },
              { memberId: 'd', weight: 1 },
            ]),
          },
          {
            paidByMemberId: 'b',
            totalBaseMinor: 6000,
            allocations: allocateByWeights(6000, [
              { memberId: 'a', weight: 1 },
              { memberId: 'b', weight: 1 },
              { memberId: 'c', weight: 1 },
              { memberId: 'd', weight: 1 },
            ]),
          },
        ]
      );

      expect(balances.reduce((s, b) => s + b.netBalanceMinor, 0)).toBe(0);
      // Totalowed per person = 4000. A: +6000, B: +2000, C: -4000, D: -4000
      // Greedy: C->A 4000, D->A 2000, D->B 2000 (3 transfers)
      expect(transfers.length).toBe(3);
      expect(transfers.reduce((s, t) => s + t.amountMinor, 0)).toBe(8000);
    });
  });
});
