import { NextRequest, NextResponse } from 'next/server';
import { eq, and, ne } from 'drizzle-orm';
import { db, shareLinks, receipts, members } from '@/db';
import { toolBuildReport } from '@/lib/agent/tools';

export async function GET(
  _req: NextRequest,
  { params }: { params: { token: string } }
) {
  const link = db
    .select()
    .from(shareLinks)
    .where(eq(shareLinks.token, params.token))
    .get();

  if (!link) {
    return NextResponse.json({ error: 'Share link not found' }, { status: 404 });
  }

  if (link.expiresAt && new Date(link.expiresAt) < new Date()) {
    return NextResponse.json({ error: 'Share link expired' }, { status: 410 });
  }

  const report = await toolBuildReport({ workspaceId: link.workspaceId });
  const wsMembers = db
    .select()
    .from(members)
    .where(eq(members.workspaceId, link.workspaceId))
    .all();
  const memberMap = new Map(wsMembers.map((m) => [m.id, m.name]));

  const activeReceipts = db
    .select()
    .from(receipts)
    .where(
      and(
        eq(receipts.workspaceId, link.workspaceId),
        ne(receipts.status, 'merged')
      )
    )
    .all()
    .map((r) => ({
      id: r.id,
      date: r.date,
      merchant: r.merchant,
      category: r.category,
      paidBy: r.paidByMemberId ? memberMap.get(r.paidByMemberId) ?? '—' : '—',
      currency: r.currency,
      totalMinor: r.totalMinor,
      totalBaseMinor: r.totalBaseMinor,
      status: r.status,
    }));

  return NextResponse.json({ report, receipts: activeReceipts });
}
