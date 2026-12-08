import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { db, workspaces, members, fxRates } from '@/db';
import { newId } from '@/lib/agent/tools';

const CreateWorkspaceSchema = z.object({
  name: z.string().min(1).max(100),
  baseCurrency: z.string().length(3).default('USD'),
  retainImages: z.boolean().default(true),
  members: z
    .array(
      z.object({
        name: z.string().min(1),
        email: z.string().email().optional().or(z.literal('')),
      })
    )
    .min(1),
});

export async function GET() {
  const allWs = db.select().from(workspaces).all();
  const result = allWs.map((ws) => {
    const wsMembers = db
      .select()
      .from(members)
      .where(eq(members.workspaceId, ws.id))
      .all();
    return { ...ws, members: wsMembers };
  });
  return NextResponse.json({ workspaces: result });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = CreateWorkspaceSchema.parse(body);
    const now = new Date().toISOString();
    const wsId = newId('ws');

    await db.insert(workspaces).values({
      id: wsId,
      name: parsed.name.trim(),
      baseCurrency: parsed.baseCurrency.toUpperCase(),
      retainImages: parsed.retainImages,
      createdAt: now,
    });

    const createdMembers = [];
    for (const m of parsed.members) {
      const mId = newId('mem');
      const row = {
        id: mId,
        workspaceId: wsId,
        name: m.name.trim(),
        email: m.email ? m.email.trim() : null,
        createdAt: now,
      };
      await db.insert(members).values(row);
      createdMembers.push(row);
    }

    // Seed common default FX rate if baseCurrency is USD
    if (parsed.baseCurrency.toUpperCase() === 'USD') {
      await db.insert(fxRates).values({
        id: newId('fx'),
        workspaceId: wsId,
        fromCurrency: 'GBP',
        toCurrency: 'USD',
        rate: 1.27,
        updatedAt: now,
      });
    }

    return NextResponse.json(
      {
        workspace: {
          id: wsId,
          name: parsed.name.trim(),
          baseCurrency: parsed.baseCurrency.toUpperCase(),
          retainImages: parsed.retainImages,
          createdAt: now,
          members: createdMembers,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid request';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
