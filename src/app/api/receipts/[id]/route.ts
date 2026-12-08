import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { eq, and } from 'drizzle-orm';
import { db, receipts, flags, editsLog } from '@/db';
import {
  toolUpdateReceiptField,
  toolValidateReceipt,
  newId,
} from '@/lib/agent/tools';
import { UpdatableFieldSchema } from '@/lib/agent/schemas';

const PatchReceiptSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('update_field'),
    field: UpdatableFieldSchema,
    newValue: z.union([z.string(), z.number(), z.null()]),
    reason: z.string().min(1),
    actor: z.string().default('user'),
  }),
  z.object({
    action: z.literal('approve'),
    actor: z.string().default('user'),
  }),
  z.object({
    action: z.literal('resolve_flag'),
    flagId: z.string(),
    actor: z.string().default('user'),
  }),
  z.object({
    action: z.literal('merge_duplicate'),
    targetReceiptId: z.string(),
    actor: z.string().default('user'),
  }),
]);

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const receipt = db
      .select()
      .from(receipts)
      .where(eq(receipts.id, params.id))
      .get();
    if (!receipt) {
      return NextResponse.json({ error: 'Receipt not found' }, { status: 404 });
    }

    const body = await req.json();
    const parsed = PatchReceiptSchema.parse(body);
    const now = new Date().toISOString();

    if (parsed.action === 'update_field') {
      const result = await toolUpdateReceiptField({
        receiptId: params.id,
        field: parsed.field,
        newValue: parsed.newValue,
        reason: parsed.reason,
        actor: parsed.actor,
      });
      await toolValidateReceipt({ receiptId: params.id });
      return NextResponse.json({ result });
    }

    if (parsed.action === 'approve') {
      await db
        .update(flags)
        .set({ resolved: true, resolvedBy: parsed.actor, resolvedAt: now })
        .where(and(eq(flags.receiptId, params.id), eq(flags.resolved, false)));

      await db.insert(editsLog).values({
        id: newId('edt'),
        receiptId: params.id,
        field: 'status',
        oldValue: receipt.status,
        newValue: 'approved',
        reason: 'Approved by reviewer in Review Queue',
        actor: parsed.actor,
        createdAt: now,
      });

      await db
        .update(receipts)
        .set({ status: 'approved', updatedAt: now })
        .where(eq(receipts.id, params.id));

      return NextResponse.json({ ok: true, status: 'approved' });
    }

    if (parsed.action === 'resolve_flag') {
      await db
        .update(flags)
        .set({ resolved: true, resolvedBy: parsed.actor, resolvedAt: now })
        .where(
          and(eq(flags.id, parsed.flagId), eq(flags.receiptId, params.id))
        );

      const remaining = db
        .select()
        .from(flags)
        .where(and(eq(flags.receiptId, params.id), eq(flags.resolved, false)))
        .all();

      if (remaining.length === 0) {
        await db
          .update(receipts)
          .set({ status: 'approved', updatedAt: now })
          .where(eq(receipts.id, params.id));
      }

      return NextResponse.json({ ok: true, remainingFlags: remaining.length });
    }

    // merge_duplicate
    await db
      .update(flags)
      .set({ resolved: true, resolvedBy: parsed.actor, resolvedAt: now })
      .where(and(eq(flags.receiptId, params.id), eq(flags.resolved, false)));

    await db.insert(editsLog).values({
      id: newId('edt'),
      receiptId: params.id,
      field: 'status',
      oldValue: receipt.status,
      newValue: 'merged',
      reason: `Merged duplicate into ${parsed.targetReceiptId}`,
      actor: parsed.actor,
      createdAt: now,
    });

    await db
      .update(receipts)
      .set({
        status: 'merged',
        mergedIntoId: parsed.targetReceiptId,
        updatedAt: now,
      })
      .where(eq(receipts.id, params.id));

    return NextResponse.json({ ok: true, status: 'merged' });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Invalid request' },
      { status: 400 }
    );
  }
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  await db.delete(receipts).where(eq(receipts.id, params.id));
  return NextResponse.json({ ok: true });
}
