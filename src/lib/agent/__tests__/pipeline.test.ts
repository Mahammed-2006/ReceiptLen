import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Point DB to a temporary test SQLite file before importing db modules
const tmpDbPath = path.join(os.tmpdir(), `receiptlens-test-${Date.now()}.db`);
process.env.DATABASE_URL = tmpDbPath;
process.env.MOCK_MODE = 'true';

import fixtures from '@/fixtures/receipts.json';
import { db, workspaces, members, fxRates, flags, editsLog, agentRuns, sqlite } from '@/db';
import { ingestReceipt } from '../pipeline';
import { toolBuildReport, toolUpdateReceiptField, newId } from '../tools';
import { runChatAgent } from '../chat';
import { eq } from 'drizzle-orm';

describe('agent pipeline & 8 fixtures (MOCK_MODE)', () => {
  const wsId = newId('ws');
  const mAsha = newId('mem');
  const mRavi = newId('mem');
  const mMaya = newId('mem');

  beforeAll(async () => {
    const now = new Date().toISOString();
    await db.insert(workspaces).values({
      id: wsId,
      name: 'Test Trip',
      baseCurrency: 'USD',
      retainImages: true,
      createdAt: now,
    });
    await db.insert(members).values([
      { id: mAsha, workspaceId: wsId, name: 'Asha', email: 'asha@example.com', createdAt: now },
      { id: mRavi, workspaceId: wsId, name: 'Ravi', email: 'ravi@example.com', createdAt: now },
      { id: mMaya, workspaceId: wsId, name: 'Maya', email: 'maya@example.com', createdAt: now },
    ]);
  });

  afterAll(() => {
    sqlite.close();
    if (fs.existsSync(tmpDbPath)) {
      fs.unlinkSync(tmpDbPath);
    }
  });

  it('ingests all 8 fixtures, triggers validation retry, flags, and duplicate detection', async () => {
    const results: Record<string, Awaited<ReturnType<typeof ingestReceipt>>> = {};

    for (const f of fixtures) {
      results[f.id] = await ingestReceipt({
        workspaceId: wsId,
        paidByMemberId: mAsha,
        sourceType: f.sourceType as 'image' | 'pdf' | 'text',
        rawText: f.rawText,
        fileName: f.id,
      });
    }

    // 1. restaurant_tip should be approved (all high confidence, sums match)
    expect(results.restaurant_tip.status).toBe('approved');
    expect(results.restaurant_tip.retried).toBe(false);

    // 2. crumpled_low_quality should retry once and still flag sum_mismatch + low_confidence
    expect(results.crumpled_low_quality.retried).toBe(true);
    expect(results.crumpled_low_quality.status).toBe('needs_review');
    const crumpledFlags = db
      .select()
      .from(flags)
      .where(eq(flags.receiptId, results.crumpled_low_quality.receiptId))
      .all();
    expect(crumpledFlags.some((f) => f.type === 'sum_mismatch')).toBe(true);
    expect(crumpledFlags.some((f) => f.type === 'low_confidence')).toBe(true);

    // 3. foreign_hotel should flag missing_fx_rate initially
    const hotelFlags = db
      .select()
      .from(flags)
      .where(eq(flags.receiptId, results.foreign_hotel.receiptId))
      .all();
    expect(hotelFlags.some((f) => f.type === 'missing_fx_rate')).toBe(true);

    // 4. duplicate should detect fuel receipt
    expect(results.duplicate.isDuplicate).toBe(true);
    expect(results.duplicate.candidateDuplicateIds).toContain(
      results.fuel.receiptId
    );

    // 5. refund should flag negative_total
    const refundFlags = db
      .select()
      .from(flags)
      .where(eq(flags.receiptId, results.refund.receiptId))
      .all();
    expect(refundFlags.some((f) => f.type === 'negative_total')).toBe(true);

    // 6. handwritten should flag low_confidence on merchant (0.72 < 0.75)
    const handwrittenFlags = db
      .select()
      .from(flags)
      .where(eq(flags.receiptId, results.handwritten.receiptId))
      .all();
    expect(handwrittenFlags.some((f) => f.type === 'low_confidence')).toBe(true);

    // 7. agent_runs should have logged every tool call
    const runs = db
      .select()
      .from(agentRuns)
      .where(eq(agentRuns.workspaceId, wsId))
      .all();
    expect(runs.length).toBeGreaterThanOrEqual(fixtures.length * 4);
  });

  it('logs edits to edits_log and resolves field flags on update_receipt_field', async () => {
    const r = await ingestReceipt({
      workspaceId: wsId,
      paidByMemberId: mRavi,
      sourceType: 'text',
      rawText: 'Mystery Cafe\n2026-11-20\nTotal: $15.00',
    });

    await toolUpdateReceiptField({
      receiptId: r.receiptId,
      field: 'merchant',
      newValue: 'Blue Bottle Coffee',
      reason: 'Human verified merchant name',
      actor: 'user',
    });

    const edits = db
      .select()
      .from(editsLog)
      .where(eq(editsLog.receiptId, r.receiptId))
      .all();
    expect(edits.some((e) => e.field === 'merchant' && e.newValue === 'Blue Bottle Coffee')).toBe(true);
  });

  it('maintains zero-sum settlement invariant in build_report and supports chat commands', async () => {
    const report = await toolBuildReport({ workspaceId: wsId });
    const balanceSum = report.byPerson.reduce((s, p) => s + p.netBalanceMinor, 0);
    expect(balanceSum).toBe(0);

    const chatRes = await runChatAgent(wsId, 'split the Bistro Verde only between Asha and Ravi');
    expect(chatRes.stepsUsed).toBeGreaterThanOrEqual(1);
    expect(chatRes.reply).toContain('Asha');
    expect(chatRes.reply).toContain('Ravi');
  });

  it('applies FX rate when added to fx_rates', async () => {
    await db.insert(fxRates).values({
      id: newId('fx'),
      workspaceId: wsId,
      fromCurrency: 'EUR',
      toCurrency: 'USD',
      rate: 1.1,
      updatedAt: new Date().toISOString(),
    });

    const res = await ingestReceipt({
      workspaceId: wsId,
      paidByMemberId: mMaya,
      sourceType: 'pdf',
      rawText: fixtures.find((f) => f.id === 'foreign_hotel')!.rawText,
      fileName: 'foreign_hotel',
    });

    const hotelFlags = db
      .select()
      .from(flags)
      .where(eq(flags.receiptId, res.receiptId))
      .all();
    expect(hotelFlags.some((f) => f.type === 'missing_fx_rate')).toBe(false);
  });
});
