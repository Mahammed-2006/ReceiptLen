import crypto from 'crypto';
import { eq, and } from 'drizzle-orm';
import {
  db,
  workspaces,
  members,
  receipts,
  lineItems,
  fxRates,
  flags,
} from '@/db';
import { convertFxMinor } from '@/lib/money';
import { ExtractionOutput } from './schemas';
import {
  newId,
  toolExtractReceipt,
  toolValidateReceipt,
  toolCategorize,
  toolFindDuplicates,
  toolSetSplit,
} from './tools';

export interface IngestReceiptParams {
  workspaceId: string;
  paidByMemberId?: string;
  sourceType: 'image' | 'pdf' | 'text';
  rawText?: string;
  imageBase64?: string;
  mimeType?: string;
  fileName?: string;
}

export interface IngestReceiptResult {
  receiptId: string;
  status: string;
  retried: boolean;
  isDuplicate: boolean;
  candidateDuplicateIds: string[];
  flagsCount: number;
}

function computeHash(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex').slice(0, 32);
}

function hasArithmeticMismatch(ext: ExtractionOutput): string | null {
  const errors: string[] = [];
  if (ext.line_items.length > 0 && ext.subtotal_minor.value !== null) {
    const itemSum = ext.line_items.reduce((s, li) => s + li.total_minor, 0);
    if (Math.abs(itemSum - ext.subtotal_minor.value) > 2) {
      errors.push(
        `Line items sum (${itemSum}) != subtotal (${ext.subtotal_minor.value}).`
      );
    }
  }
  if (ext.total_minor.value !== null) {
    const sub = ext.subtotal_minor.value ?? ext.total_minor.value;
    const tax = ext.tax_minor.value ?? 0;
    const tip = ext.tip_minor.value ?? 0;
    const computed = sub + tax + tip;
    if (Math.abs(computed - ext.total_minor.value) > 2) {
      errors.push(
        `Subtotal (${sub}) + Tax (${tax}) + Tip (${tip}) = ${computed} != Total (${ext.total_minor.value}).`
      );
    }
  }
  return errors.length > 0 ? errors.join(' ') : null;
}

/**
 * Full agent ingestion pipeline (bounded <= 8 tool steps):
 * 1. extract_receipt
 * 2. Check arithmetic; if mismatch, retry extract_receipt ONCE with error feedback
 * 3. Persist receipt + line_items + FX conversion
 * 4. validate_receipt
 * 5. categorize
 * 6. find_duplicates
 * 7. set_split (default equal across all workspace members)
 */
export async function ingestReceipt(
  params: IngestReceiptParams
): Promise<IngestReceiptResult> {
  const workspace = db
    .select()
    .from(workspaces)
    .where(eq(workspaces.id, params.workspaceId))
    .get();
  if (!workspace) {
    throw new Error(`Workspace not found: ${params.workspaceId}`);
  }

  const wsMembers = db
    .select()
    .from(members)
    .where(eq(members.workspaceId, workspace.id))
    .all();

  const receiptId = newId('rcp');
  const now = new Date().toISOString();
  const hashSource = params.imageBase64 ?? params.rawText ?? params.fileName ?? receiptId;
  const imageHash = computeHash(hashSource);

  // Step 1: Extract
  let extraction = await toolExtractReceipt(
    {
      workspaceId: workspace.id,
      receiptId,
      rawText: params.rawText,
      imageBase64: params.imageBase64,
      mimeType: params.mimeType,
    },
    params.fileName
  );

  // Step 2: Retry once if arithmetic mismatch
  let retried = false;
  const arithmeticError = hasArithmeticMismatch(extraction);
  if (arithmeticError) {
    retried = true;
    extraction = await toolExtractReceipt(
      {
        workspaceId: workspace.id,
        receiptId,
        rawText: params.rawText,
        imageBase64: params.imageBase64,
        mimeType: params.mimeType,
        retryError: arithmeticError,
      },
      params.fileName
    );
  }

  // Step 3: Normalize & compute FX
  const currency = (extraction.currency.value ?? workspace.baseCurrency).toUpperCase();
  const totalMinor = extraction.total_minor.value;
  let totalBaseMinor: number | null = totalMinor;

  if (totalMinor !== null && currency !== workspace.baseCurrency.toUpperCase()) {
    const fx = db
      .select()
      .from(fxRates)
      .where(
        and(
          eq(fxRates.workspaceId, workspace.id),
          eq(fxRates.fromCurrency, currency),
          eq(fxRates.toCurrency, workspace.baseCurrency.toUpperCase())
        )
      )
      .get();
    if (fx) {
      totalBaseMinor = convertFxMinor(
        totalMinor,
        currency,
        workspace.baseCurrency,
        fx.rate
      );
    }
  }

  const confidenceMap = {
    merchant: extraction.merchant.confidence,
    date: extraction.date.confidence,
    currency: extraction.currency.confidence,
    payment_method: extraction.payment_method.confidence,
    subtotal_minor: extraction.subtotal_minor.confidence,
    tax_minor: extraction.tax_minor.confidence,
    tip_minor: extraction.tip_minor.confidence,
    total_minor: extraction.total_minor.confidence,
  };

  const paidBy = params.paidByMemberId ?? wsMembers[0]?.id ?? null;

  // Respect workspace retainImages setting
  const storedImageData =
    workspace.retainImages && params.imageBase64 ? params.imageBase64 : null;

  await db.insert(receipts).values({
    id: receiptId,
    workspaceId: workspace.id,
    paidByMemberId: paidBy,
    merchant: extraction.merchant.value,
    merchantRaw: extraction.merchant.value,
    date: extraction.date.value,
    currency,
    paymentMethod: extraction.payment_method.value,
    subtotalMinor: extraction.subtotal_minor.value,
    taxMinor: extraction.tax_minor.value,
    tipMinor: extraction.tip_minor.value,
    totalMinor,
    baseCurrency: workspace.baseCurrency,
    totalBaseMinor,
    category: extraction.suggested_category,
    categoryReason: extraction.category_reason,
    status: 'pending',
    sourceType: params.sourceType,
    rawText: params.rawText ?? null,
    imageData: storedImageData,
    imageHash,
    confidenceJson: JSON.stringify(confidenceMap),
    notes: extraction.notes,
    createdAt: now,
    updatedAt: now,
  });

  for (let i = 0; i < extraction.line_items.length; i++) {
    const li = extraction.line_items[i];
    await db.insert(lineItems).values({
      id: newId('li'),
      receiptId,
      name: li.name,
      quantity: li.quantity,
      unitPriceMinor: li.unit_price_minor,
      totalMinor: li.total_minor,
      confidence: li.confidence,
      sortOrder: i,
    });
  }

  // Step 4: Validate
  await toolValidateReceipt({ receiptId });

  // Step 5: Categorize (logs if changed, records agent run)
  await toolCategorize({
    receiptId,
    category: extraction.suggested_category,
    reason: extraction.category_reason,
  });

  // Step 6: Duplicate detection
  const dupResult = await toolFindDuplicates({ receiptId });

  // Step 7: Default equal split across workspace members if totalMinor is known
  if (totalMinor !== null && wsMembers.length > 0 && paidBy) {
    await toolSetSplit({
      receiptId,
      mode: 'equal',
      paidByMemberId: paidBy,
      participants: wsMembers.map((m) => ({ memberId: m.id })),
    });
  }

  const updated = db
    .select()
    .from(receipts)
    .where(eq(receipts.id, receiptId))
    .get();
  const receiptFlags = db
    .select()
    .from(flags)
    .where(and(eq(flags.receiptId, receiptId), eq(flags.resolved, false)))
    .all();

  return {
    receiptId,
    status: updated?.status ?? 'needs_review',
    retried,
    isDuplicate: dupResult.isDuplicate,
    candidateDuplicateIds: dupResult.candidateReceiptIds,
    flagsCount: receiptFlags.length,
  };
}
