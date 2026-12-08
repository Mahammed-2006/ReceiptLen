import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db, shareLinks } from '@/db';
import { newId } from '@/lib/agent/tools';

export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  const links = db
    .select()
    .from(shareLinks)
    .where(eq(shareLinks.workspaceId, params.id))
    .all();
  return NextResponse.json({ links });
}

export async function POST(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  const token = crypto.randomBytes(24).toString('base64url');
  const link = {
    id: newId('shr'),
    workspaceId: params.id,
    token,
    createdAt: new Date().toISOString(),
    expiresAt: null,
  };
  await db.insert(shareLinks).values(link);
  return NextResponse.json({ link }, { status: 201 });
}
