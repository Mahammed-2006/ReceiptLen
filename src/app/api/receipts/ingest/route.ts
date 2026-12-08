import { NextRequest, NextResponse } from 'next/server';
import { ingestReceipt } from '@/lib/agent/pipeline';
import { MAX_UPLOAD_BYTES } from '@/lib/agent/extractor';

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
]);

export async function POST(req: NextRequest) {
  try {
    const contentType = req.headers.get('content-type') || '';

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const workspaceId = String(formData.get('workspaceId') || '');
      const paidByMemberId = formData.get('paidByMemberId')
        ? String(formData.get('paidByMemberId'))
        : undefined;
      const rawText = formData.get('rawText')
        ? String(formData.get('rawText'))
        : undefined;

      if (!workspaceId) {
        return NextResponse.json(
          { error: 'workspaceId is required' },
          { status: 400 }
        );
      }

      const files = formData.getAll('files') as File[];
      const results = [];

      for (const file of files) {
        if (file.size === 0) {
          return NextResponse.json(
            { error: `File "${file.name}" is empty or unreadable.` },
            { status: 400 }
          );
        }
        if (file.size > MAX_UPLOAD_BYTES) {
          return NextResponse.json(
            {
              error: `File "${file.name}" exceeds the 10 MB upload limit (${(
                file.size /
                (1024 * 1024)
              ).toFixed(1)} MB).`,
            },
            { status: 413 }
          );
        }

        const mime = file.type || 'application/octet-stream';
        if (!ALLOWED_MIME_TYPES.has(mime) && !file.name.endsWith('.txt')) {
          return NextResponse.json(
            {
              error: `Unsupported file type "${mime}" for "${file.name}". Upload PNG, JPG, WEBP, GIF, PDF, or TXT.`,
            },
            { status: 400 }
          );
        }

        const buf = Buffer.from(await file.arrayBuffer());
        if (mime === 'text/plain' || file.name.endsWith('.txt')) {
          const textContent = buf.toString('utf8');
          const res = await ingestReceipt({
            workspaceId,
            paidByMemberId,
            sourceType: 'text',
            rawText: textContent,
            fileName: file.name,
          });
          results.push(res);
        } else {
          const sourceType = mime === 'application/pdf' ? 'pdf' : 'image';
          const base64 = `data:${mime};base64,${buf.toString('base64')}`;
          const res = await ingestReceipt({
            workspaceId,
            paidByMemberId,
            sourceType,
            imageBase64: base64,
            mimeType: mime,
            fileName: file.name,
          });
          results.push(res);
        }
      }

      if (rawText && rawText.trim().length > 0) {
        const res = await ingestReceipt({
          workspaceId,
          paidByMemberId,
          sourceType: 'text',
          rawText: rawText.trim(),
        });
        results.push(res);
      }

      if (results.length === 0) {
        return NextResponse.json(
          { error: 'No files or receipt text provided.' },
          { status: 400 }
        );
      }

      return NextResponse.json({ results }, { status: 201 });
    }

    // JSON body (pasted text)
    const body = await req.json();
    const { workspaceId, paidByMemberId, rawText, sourceType } = body;
    if (!workspaceId || !rawText || !String(rawText).trim()) {
      return NextResponse.json(
        { error: 'workspaceId and rawText are required' },
        { status: 400 }
      );
    }

    const res = await ingestReceipt({
      workspaceId,
      paidByMemberId,
      sourceType: sourceType || 'text',
      rawText: String(rawText).trim(),
    });

    return NextResponse.json({ results: [res] }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Ingestion failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
