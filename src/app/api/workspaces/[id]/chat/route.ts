import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { runChatAgent } from '@/lib/agent/chat';

const ChatRequestSchema = z.object({
  message: z.string().min(1).max(2000),
});

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const body = await req.json();
    const { message } = ChatRequestSchema.parse(body);
    const response = await runChatAgent(params.id, message);
    return NextResponse.json(response);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Chat request failed' },
      { status: 400 }
    );
  }
}
