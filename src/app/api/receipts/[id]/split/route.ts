import { NextRequest, NextResponse } from 'next/server';
import { toolSetSplit } from '@/lib/agent/tools';

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const body = await req.json();
    const result = await toolSetSplit({
      ...body,
      receiptId: params.id,
    });
    return NextResponse.json({ result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to set split' },
      { status: 400 }
    );
  }
}
