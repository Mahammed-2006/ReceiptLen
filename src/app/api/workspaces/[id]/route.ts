import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { eq, and, desc } from 'drizzle-orm';
import {
  db,
  workspaces,
  members,
  receipts,
  lineItems,
  splits,
  flags,
  editsLog,
  fxRates,
  agentRuns,
} from '@/db';
import { convertFxMinor } from '@/lib/money';
import { newId } from '@/lib/agent/tools';

export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  const ws = db
    .select()
    .from(workspaces)
    .where(eq(workspaces.id, params.id))
    .get();
  if (!ws) {
    return NextResponse.json({ error: 'Workspace not found' }, { status: 404 });
  }

  const wsMembers = db
    .select()
    .from(members)
    .where(eq(members.workspaceId, ws.id))
    .all();

  const wsReceipts = db
    .select()
    .from(receipts)
    .where(eq(receipts.workspaceId, ws.id))
    .orderBy(desc(receipts.createdAt))
    .all();

  const enrichedReceipts = wsReceipts.map((r) => ({
    ...r,
    lineItems: db
      .select()
      .from(lineItems)
      .where(eq(lineItems.receiptId, r.id))
      .all(),
    splits: db.select().from(splits).where(eq(splits.receiptId, r.id)).all(),
    flags: db.select().from(flags).where(eq(flags.receiptId, r.id)).all(),
    edits: db
      .select()
      .from(editsLog)
      .where(eq(editsLog.receiptId, r.id))
      .orderBy(desc(editsLog.createdAt))
      .all(),
  }));

  const wsFx = db
    .select()
    .from(fxRates)
    .where(eq(fxRates.workspaceId, ws.id))
    .all();

  const recentRuns = db
    .select()
    .from(agentRuns)
    .where(eq(agentRuns.workspaceId, ws.id))
    .orderBy(desc(agentRuns.createdAt))
    .limit(30)
    .all();

  return NextResponse.json({
    workspace: ws,
    members: wsMembers,
    receipts: enrichedReceipts,
    fxRates: wsFx,
    agentRuns: recentRuns,
  });
}

const PatchWorkspaceSchema = z.object({
  name: z.string().min(1).optional(),
  baseCurrency: z.string().length(3).optional(),
  retainImages: z.boolean().optional(),
});

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const body = await req.json();
    const parsed = PatchWorkspaceSchema.parse(body);
    const updateData: Record<string, unknown> = {};
    if (parsed.name !== undefined) updateData.name = parsed.name.trim();
    if (parsed.baseCurrency !== undefined)
      updateData.baseCurrency = parsed.baseCurrency.toUpperCase();
    if (parsed.retainImages !== undefined)
      updateData.retainImages = parsed.retainImages;

    await db
      .update(workspaces)
      .set(updateData)
      .where(eq(workspaces.id, params.id));

    const updated = db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, params.id))
      .get();
    return NextResponse.json({ workspace: updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Invalid request' },
      { status: 400 }
    );
  }
}

const ActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('add_member'),
    name: z.string().min(1),
    email: z.string().email().optional().or(z.literal('')),
  }),
  z.object({
    action: z.literal('upsert_fx'),
    fromCurrency: z.string().length(3),
    toCurrency: z.string().length(3),
    rate: z.number().positive(),
  }),
]);

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const body = await req.json();
    const parsed = ActionSchema.parse(body);
    const now = new Date().toISOString();

    if (parsed.action === 'add_member') {
      const member = {
        id: newId('mem'),
        workspaceId: params.id,
        name: parsed.name.trim(),
        email: parsed.email ? parsed.email.trim() : null,
        createdAt: now,
      };
      await db.insert(members).values(member);
      return NextResponse.json({ member }, { status: 201 });
    }

    // upsert_fx
    const fromCur = parsed.fromCurrency.toUpperCase();
    const toCur = parsed.toCurrency.toUpperCase();
    const existing = db
      .select()
      .from(fxRates)
      .where(
        and(
          eq(fxRates.workspaceId, params.id),
          eq(fxRates.fromCurrency, fromCur),
          eq(fxRates.toCurrency, toCur)
        )
      )
      .get();

    if (existing) {
      await db
        .update(fxRates)
        .set({ rate: parsed.rate, updatedAt: now })
        .where(eq(fxRates.id, existing.id));
    } else {
      await db.insert(fxRates).values({
        id: newId('fx'),
        workspaceId: params.id,
        fromCurrency: fromCur,
        toCurrency: toCur,
        rate: parsed.rate,
        updatedAt: now,
      });
    }

    // Recompute totalBaseMinor & resolve missing_fx_rate flags for matching receipts
    const wsReceipts = db
      .select()
      .from(receipts)
      .where(
        and(
          eq(receipts.workspaceId, params.id),
          eq(receipts.currency, fromCur)
        )
      )
      .all();

    for (const r of wsReceipts) {
      if (r.totalMinor !== null) {
        const converted = convertFxMinor(r.totalMinor, fromCur, toCur, parsed.rate);
        await db
          .update(receipts)
          .set({ totalBaseMinor: converted, updatedAt: now })
          .where(eq(receipts.id, r.id));
        await db
          .update(flags)
          .set({ resolved: true, resolvedBy: 'system', resolvedAt: now })
          .where(
            and(
              eq(flags.receiptId, r.id),
              eq(flags.type, 'missing_fx_rate'),
              eq(flags.resolved, false)
            )
          );
      }
    }

    return NextResponse.json({ ok: true, fromCurrency: fromCur, toCurrency: toCur, rate: parsed.rate });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Invalid request' },
      { status: 400 }
    );
  }
}
