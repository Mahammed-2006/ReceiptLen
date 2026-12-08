import crypto from 'crypto';
import { eq, and, ne } from 'drizzle-orm';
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
import {
  computeSplit,
  allocateWithProportionalTaxAndTip,
  computeSettlement,
  convertFxMinor,
  SplitAllocation,
} from '@/lib/money';
import { runExtraction } from './extractor';
import {
  ExtractReceiptInputSchema,
  ExtractionOutputSchema,
  ValidateReceiptInputSchema,
  ValidateReceiptOutputSchema,
  CategorizeInputSchema,
  CategorizeOutputSchema,
  FindDuplicatesInputSchema,
  FindDuplicatesOutputSchema,
  SetSplitInputSchema,
  SetSplitOutputSchema,
  BuildReportInputSchema,
  AskUserInputSchema,
  AskUserOutputSchema,
  UpdateReceiptFieldInputSchema,
  UpdateReceiptFieldOutputSchema,
  FlagType,
} from './schemas';

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

export function normalizeMerchant(name: string | null | undefined): string {
  if (!name) return '';
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function logAgentRun(params: {
  workspaceId: string;
  receiptId?: string | null;
  toolName: string;
  input: unknown;
  output: unknown;
  tokensUsed?: number;
  latencyMs: number;
  status: 'success' | 'error';
  errorMessage?: string;
}): Promise<void> {
  await db.insert(agentRuns).values({
    id: newId('run'),
    workspaceId: params.workspaceId,
    receiptId: params.receiptId ?? null,
    toolName: params.toolName,
    inputJson: JSON.stringify(params.input),
    outputJson: JSON.stringify(params.output),
    tokensUsed: params.tokensUsed ?? 0,
    latencyMs: params.latencyMs,
    status: params.status,
    errorMessage: params.errorMessage ?? null,
    createdAt: new Date().toISOString(),
  });
}

async function executeTool<I, O>(
  workspaceId: string,
  receiptId: string | null | undefined,
  toolName: string,
  rawInput: I,
  fn: () => Promise<{ output: O; tokensUsed?: number }>
): Promise<O> {
  const start = Date.now();
  try {
    const { output, tokensUsed } = await fn();
    await logAgentRun({
      workspaceId,
      receiptId,
      toolName,
      input: rawInput,
      output,
      tokensUsed: tokensUsed ?? 0,
      latencyMs: Date.now() - start,
      status: 'success',
    });
    return output;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await logAgentRun({
      workspaceId,
      receiptId,
      toolName,
      input: rawInput,
      output: { error: message },
      tokensUsed: 0,
      latencyMs: Date.now() - start,
      status: 'error',
      errorMessage: message,
    });
    throw err;
  }
}

/**
 * 1. extract_receipt
 */
export async function toolExtractReceipt(
  rawInput: unknown,
  fileName?: string
) {
  const input = ExtractReceiptInputSchema.parse(rawInput);
  return executeTool(
    input.workspaceId,
    input.receiptId,
    'extract_receipt',
    { ...input, imageBase64: input.imageBase64 ? '[redacted]' : undefined },
    async () => {
      const { extraction, tokensUsed } = await runExtraction({
        rawText: input.rawText,
        imageBase64: input.imageBase64,
        mimeType: input.mimeType,
        fileName,
        retryError: input.retryError,
      });
      return {
        output: ExtractionOutputSchema.parse(extraction),
        tokensUsed,
      };
    }
  );
}

/**
 * 2. validate_receipt
 */
export async function toolValidateReceipt(rawInput: unknown) {
  const input = ValidateReceiptInputSchema.parse(rawInput);
  const receipt = db
    .select()
    .from(receipts)
    .where(eq(receipts.id, input.receiptId))
    .get();
  if (!receipt) {
    throw new Error(`Receipt not found: ${input.receiptId}`);
  }

  return executeTool(
    receipt.workspaceId,
    receipt.id,
    'validate_receipt',
    input,
    async () => {
      const errors: string[] = [];
      const flagsToRaise: { type: FlagType; field: string | null; message: string }[] = [];

      const items = db
        .select()
        .from(lineItems)
        .where(eq(lineItems.receiptId, receipt.id))
        .all();

      // 1. Line items sum to subtotal
      if (items.length > 0 && receipt.subtotalMinor !== null) {
        const itemsSum = items.reduce((s, item) => s + item.totalMinor, 0);
        if (Math.abs(itemsSum - receipt.subtotalMinor) > 2) {
          const msg = `Line items sum (${itemsSum}) does not match subtotal (${receipt.subtotalMinor}).`;
          errors.push(msg);
          flagsToRaise.push({
            type: 'sum_mismatch',
            field: 'subtotal_minor',
            message: msg,
          });
        }
      }

      // 2. Subtotal + tax + tip = total (±2 minor units)
      if (receipt.totalMinor !== null) {
        const sub = receipt.subtotalMinor ?? receipt.totalMinor;
        const tax = receipt.taxMinor ?? 0;
        const tip = receipt.tipMinor ?? 0;
        const computed = sub + tax + tip;
        if (Math.abs(computed - receipt.totalMinor) > 2) {
          const msg = `Subtotal (${sub}) + Tax (${tax}) + Tip (${tip}) = ${computed}, which differs from Total (${receipt.totalMinor}).`;
          errors.push(msg);
          flagsToRaise.push({
            type: 'sum_mismatch',
            field: 'total_minor',
            message: msg,
          });
        }
      }

      // 3. Low confidence (< 0.75) or missing required field
      let conf: Record<string, number> = {};
      if (receipt.confidenceJson) {
        try {
          conf = JSON.parse(receipt.confidenceJson);
        } catch {
          conf = {};
        }
      }
      const requiredFields: { key: string; val: unknown }[] = [
        { key: 'merchant', val: receipt.merchant },
        { key: 'date', val: receipt.date },
        { key: 'total_minor', val: receipt.totalMinor },
      ];
      for (const rf of requiredFields) {
        if (rf.val === null || rf.val === undefined || rf.val === '') {
          flagsToRaise.push({
            type: 'low_confidence',
            field: rf.key,
            message: `Required field "${rf.key}" is missing or illegible.`,
          });
        }
      }
      for (const [field, score] of Object.entries(conf)) {
        if (typeof score === 'number' && score < 0.75) {
          flagsToRaise.push({
            type: 'low_confidence',
            field,
            message: `Low extraction confidence (${Math.round(score * 100)}%) on "${field}".`,
          });
        }
      }
      for (const item of items) {
        if (item.confidence < 0.75) {
          flagsToRaise.push({
            type: 'low_confidence',
            field: 'line_items',
            message: `Low confidence (${Math.round(item.confidence * 100)}%) on line item "${item.name}".`,
          });
        }
      }

      // 4. Date anomaly: future or > 1 year old
      if (receipt.date) {
        const parsedDate = new Date(`${receipt.date}T00:00:00Z`);
        if (Number.isNaN(parsedDate.getTime())) {
          flagsToRaise.push({
            type: 'date_anomaly',
            field: 'date',
            message: `Invalid receipt date "${receipt.date}".`,
          });
        } else {
          const now = new Date();
          const todayUtc = new Date(
            Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
          );
          const oneYearAgo = new Date(todayUtc);
          oneYearAgo.setUTCFullYear(oneYearAgo.getUTCFullYear() - 1);
          if (parsedDate > todayUtc) {
            flagsToRaise.push({
              type: 'date_anomaly',
              field: 'date',
              message: `Receipt date ${receipt.date} is in the future.`,
            });
          } else if (parsedDate < oneYearAgo) {
            flagsToRaise.push({
              type: 'date_anomaly',
              field: 'date',
              message: `Receipt date ${receipt.date} is more than 1 year old.`,
            });
          }
        }
      }

      // 5. Missing FX rate
      const workspace = db
        .select()
        .from(workspaces)
        .where(eq(workspaces.id, receipt.workspaceId))
        .get();
      if (
        workspace &&
        receipt.currency &&
        receipt.currency.toUpperCase() !== workspace.baseCurrency.toUpperCase()
      ) {
        const fx = db
          .select()
          .from(fxRates)
          .where(
            and(
              eq(fxRates.workspaceId, workspace.id),
              eq(fxRates.fromCurrency, receipt.currency.toUpperCase()),
              eq(fxRates.toCurrency, workspace.baseCurrency.toUpperCase())
            )
          )
          .get();
        if (!fx) {
          flagsToRaise.push({
            type: 'missing_fx_rate',
            field: 'currency',
            message: `No FX rate configured for ${receipt.currency} → ${workspace.baseCurrency}.`,
          });
        }
      }

      // 6. Negative total (refund)
      if (receipt.totalMinor !== null && receipt.totalMinor < 0) {
        flagsToRaise.push({
          type: 'negative_total',
          field: 'total_minor',
          message: `Receipt has a negative total (${receipt.totalMinor} minor units), indicating a refund.`,
        });
      }

      // Persist flags (avoid duplicating identical unresolved flags)
      const existingFlags = db
        .select()
        .from(flags)
        .where(and(eq(flags.receiptId, receipt.id), eq(flags.resolved, false)))
        .all();

      for (const f of flagsToRaise) {
        const alreadyExists = existingFlags.some(
          (ef) => ef.type === f.type && ef.field === f.field
        );
        if (!alreadyExists) {
          await db.insert(flags).values({
            id: newId('flg'),
            receiptId: receipt.id,
            type: f.type,
            field: f.field,
            message: f.message,
            resolved: false,
            createdAt: new Date().toISOString(),
          });
        }
      }

      const hasUnresolvedFlags =
        existingFlags.length > 0 || flagsToRaise.length > 0;
      const newStatus = hasUnresolvedFlags ? 'needs_review' : 'approved';
      await db
        .update(receipts)
        .set({ status: newStatus, updatedAt: new Date().toISOString() })
        .where(eq(receipts.id, receipt.id));

      return {
        output: ValidateReceiptOutputSchema.parse({
          valid: errors.length === 0,
          errors,
          flagsToRaise,
        }),
      };
    }
  );
}

/**
 * 3. categorize
 */
export async function toolCategorize(rawInput: unknown) {
  const input = CategorizeInputSchema.parse(rawInput);
  const receipt = db
    .select()
    .from(receipts)
    .where(eq(receipts.id, input.receiptId))
    .get();
  if (!receipt) throw new Error(`Receipt not found: ${input.receiptId}`);

  return executeTool(
    receipt.workspaceId,
    receipt.id,
    'categorize',
    input,
    async () => {
      const now = new Date().toISOString();
      if (receipt.category !== input.category) {
        await db.insert(editsLog).values({
          id: newId('edt'),
          receiptId: receipt.id,
          field: 'category',
          oldValue: receipt.category,
          newValue: input.category,
          reason: input.reason,
          actor: 'agent',
          createdAt: now,
        });
      }
      await db
        .update(receipts)
        .set({
          category: input.category,
          categoryReason: input.reason,
          updatedAt: now,
        })
        .where(eq(receipts.id, receipt.id));

      return {
        output: CategorizeOutputSchema.parse({
          receiptId: receipt.id,
          category: input.category,
          reason: input.reason,
        }),
      };
    }
  );
}

/**
 * 4. find_duplicates
 */
export async function toolFindDuplicates(rawInput: unknown) {
  const input = FindDuplicatesInputSchema.parse(rawInput);
  const receipt = db
    .select()
    .from(receipts)
    .where(eq(receipts.id, input.receiptId))
    .get();
  if (!receipt) throw new Error(`Receipt not found: ${input.receiptId}`);

  return executeTool(
    receipt.workspaceId,
    receipt.id,
    'find_duplicates',
    input,
    async () => {
      const others = db
        .select()
        .from(receipts)
        .where(
          and(
            eq(receipts.workspaceId, receipt.workspaceId),
            ne(receipts.id, receipt.id),
            ne(receipts.status, 'merged')
          )
        )
        .all();

      const normMerchant = normalizeMerchant(receipt.merchant);
      const candidates: string[] = [];
      let matchReason: string | undefined;

      for (const other of others) {
        if (receipt.imageHash && other.imageHash && receipt.imageHash === other.imageHash) {
          candidates.push(other.id);
          matchReason = `Identical image hash with receipt ${other.id}`;
          continue;
        }

        const otherMerchant = normalizeMerchant(other.merchant);
        if (
          normMerchant &&
          otherMerchant &&
          normMerchant === otherMerchant &&
          receipt.totalMinor !== null &&
          other.totalMinor === receipt.totalMinor &&
          receipt.date &&
          other.date
        ) {
          const d1 = new Date(`${receipt.date}T00:00:00Z`).getTime();
          const d2 = new Date(`${other.date}T00:00:00Z`).getTime();
          const diffDays = Math.abs(d1 - d2) / (1000 * 60 * 60 * 24);
          if (diffDays <= 1) {
            candidates.push(other.id);
            matchReason = `Same merchant ("${receipt.merchant}"), total (${receipt.totalMinor}), and date within 1 day of ${other.id}`;
          }
        }
      }

      if (candidates.length > 0) {
        const existing = db
          .select()
          .from(flags)
          .where(
            and(
              eq(flags.receiptId, receipt.id),
              eq(flags.type, 'possible_duplicate'),
              eq(flags.resolved, false)
            )
          )
          .get();

        if (!existing) {
          await db.insert(flags).values({
            id: newId('flg'),
            receiptId: receipt.id,
            type: 'possible_duplicate',
            field: 'merchant',
            message: `${matchReason}. Confirm whether to keep both or merge.`,
            resolved: false,
            createdAt: new Date().toISOString(),
          });
          await db
            .update(receipts)
            .set({ status: 'needs_review', updatedAt: new Date().toISOString() })
            .where(eq(receipts.id, receipt.id));
        }
      }

      return {
        output: FindDuplicatesOutputSchema.parse({
          isDuplicate: candidates.length > 0,
          candidateReceiptIds: candidates,
          matchReason,
        }),
      };
    }
  );
}

/**
 * 5. set_split
 */
export async function toolSetSplit(rawInput: unknown) {
  const input = SetSplitInputSchema.parse(rawInput);
  const receipt = db
    .select()
    .from(receipts)
    .where(eq(receipts.id, input.receiptId))
    .get();
  if (!receipt) throw new Error(`Receipt not found: ${input.receiptId}`);

  return executeTool(
    receipt.workspaceId,
    receipt.id,
    'set_split',
    input,
    async () => {
      const now = new Date().toISOString();
      const baseAmount = receipt.totalBaseMinor ?? receipt.totalMinor ?? 0;

      if (input.lineItemId) {
        const item = db
          .select()
          .from(lineItems)
          .where(eq(lineItems.id, input.lineItemId))
          .get();
        if (!item) throw new Error(`Line item not found: ${input.lineItemId}`);

        // Convert line item to base currency proportionally if needed
        const ratio =
          receipt.totalMinor && receipt.totalMinor !== 0
            ? baseAmount / receipt.totalMinor
            : 1;
        const itemBaseMinor = Math.round(item.totalMinor * ratio);

        const itemAllocs = computeSplit(
          itemBaseMinor,
          input.mode,
          input.participants
        );

        await db
          .delete(splits)
          .where(
            and(
              eq(splits.receiptId, receipt.id),
              eq(splits.lineItemId, input.lineItemId)
            )
          );

        for (const alloc of itemAllocs) {
          const participant = input.participants.find(
            (p) => p.memberId === alloc.memberId
          );
          await db.insert(splits).values({
            id: newId('spl'),
            receiptId: receipt.id,
            lineItemId: input.lineItemId,
            memberId: alloc.memberId,
            mode: input.mode,
            shareValue: participant?.value ?? null,
            amountMinor: alloc.amountMinor,
            createdAt: now,
          });
        }

        return {
          output: SetSplitOutputSchema.parse({
            receiptId: receipt.id,
            allocations: itemAllocs,
            totalAllocatedMinor: itemAllocs.reduce((s, a) => s + a.amountMinor, 0),
          }),
        };
      }

      // Receipt-level split
      const allocations = computeSplit(
        baseAmount,
        input.mode,
        input.participants
      );

      await db
        .delete(splits)
        .where(eq(splits.receiptId, receipt.id));

      for (const alloc of allocations) {
        const participant = input.participants.find(
          (p) => p.memberId === alloc.memberId
        );
        await db.insert(splits).values({
          id: newId('spl'),
          receiptId: receipt.id,
          lineItemId: null,
          memberId: alloc.memberId,
          mode: input.mode,
          shareValue: participant?.value ?? null,
          amountMinor: alloc.amountMinor,
          createdAt: now,
        });
      }

      if (receipt.paidByMemberId !== input.paidByMemberId) {
        await db.insert(editsLog).values({
          id: newId('edt'),
          receiptId: receipt.id,
          field: 'paid_by_member_id',
          oldValue: receipt.paidByMemberId,
          newValue: input.paidByMemberId,
          reason: `Split updated (${input.mode})`,
          actor: 'agent',
          createdAt: now,
        });
        await db
          .update(receipts)
          .set({ paidByMemberId: input.paidByMemberId, updatedAt: now })
          .where(eq(receipts.id, receipt.id));
      }

      return {
        output: SetSplitOutputSchema.parse({
          receiptId: receipt.id,
          allocations,
          totalAllocatedMinor: allocations.reduce((s, a) => s + a.amountMinor, 0),
        }),
      };
    }
  );
}

/**
 * Helper: resolves effective receipt allocations in base currency minor units,
 * accounting for line-item splits + proportional tax/tip if line-item splits exist.
 */
export function getEffectiveReceiptAllocations(
  receipt: typeof receipts.$inferSelect,
  workspaceMemberIds: string[]
): SplitAllocation[] {
  const baseTotal = receipt.totalBaseMinor ?? receipt.totalMinor ?? 0;
  const receiptSplits = db
    .select()
    .from(splits)
    .where(eq(splits.receiptId, receipt.id))
    .all();

  if (receiptSplits.length === 0) {
    if (workspaceMemberIds.length === 0) return [];
    return computeSplit(
      baseTotal,
      'equal',
      workspaceMemberIds.map((memberId) => ({ memberId }))
    );
  }

  const lineLevelSplits = receiptSplits.filter((s) => s.lineItemId !== null);
  if (lineLevelSplits.length > 0) {
    const ratio =
      receipt.totalMinor && receipt.totalMinor !== 0
        ? baseTotal / receipt.totalMinor
        : 1;
    const taxBase = Math.round((receipt.taxMinor ?? 0) * ratio);
    const tipBase = Math.round((receipt.tipMinor ?? 0) * ratio);
    return allocateWithProportionalTaxAndTip(
      lineLevelSplits.map((s) => ({
        memberId: s.memberId,
        amountMinor: s.amountMinor,
      })),
      taxBase,
      tipBase,
      baseTotal
    );
  }

  return receiptSplits.map((s) => ({
    memberId: s.memberId,
    amountMinor: s.amountMinor,
  }));
}

/**
 * 6. build_report
 */
export async function toolBuildReport(rawInput: unknown) {
  const input = BuildReportInputSchema.parse(rawInput);
  const workspace = db
    .select()
    .from(workspaces)
    .where(eq(workspaces.id, input.workspaceId))
    .get();
  if (!workspace) throw new Error(`Workspace not found: ${input.workspaceId}`);

  return executeTool(
    workspace.id,
    null,
    'build_report',
    input,
    async () => {
      const wsMembers = db
        .select()
        .from(members)
        .where(eq(members.workspaceId, workspace.id))
        .all();
      const memberIds = wsMembers.map((m) => m.id);
      const memberNameMap = new Map(wsMembers.map((m) => [m.id, m.name]));

      const activeReceipts = db
        .select()
        .from(receipts)
        .where(
          and(
            eq(receipts.workspaceId, workspace.id),
            ne(receipts.status, 'merged')
          )
        )
        .all();

      const byCategoryMap = new Map<string, number>();
      const byDayMap = new Map<string, number>();
      const ledgerEntries = [];
      let totalMinor = 0;

      for (const r of activeReceipts) {
        const baseAmt = r.totalBaseMinor ?? r.totalMinor ?? 0;
        totalMinor += baseAmt;

        byCategoryMap.set(
          r.category,
          (byCategoryMap.get(r.category) ?? 0) + baseAmt
        );
        const dayKey = r.date ?? 'Unknown';
        byDayMap.set(dayKey, (byDayMap.get(dayKey) ?? 0) + baseAmt);

        const paidBy = r.paidByMemberId ?? memberIds[0];
        if (paidBy) {
          const allocations = getEffectiveReceiptAllocations(r, memberIds);
          ledgerEntries.push({
            paidByMemberId: paidBy,
            totalBaseMinor: baseAmt,
            allocations,
          });
        }
      }

      const { balances, transfers } = computeSettlement(memberIds, ledgerEntries);

      const output = {
        workspaceId: workspace.id,
        workspaceName: workspace.name,
        baseCurrency: workspace.baseCurrency,
        receiptCount: activeReceipts.length,
        totalMinor,
        byPerson: balances.map((b) => ({
          memberId: b.memberId,
          name: memberNameMap.get(b.memberId) ?? b.memberId,
          paidMinor: b.paidMinor,
          owedMinor: b.owedMinor,
          netBalanceMinor: b.netBalanceMinor,
        })),
        byCategory: Array.from(byCategoryMap.entries())
          .map(([category, amountMinor]) => ({ category, amountMinor }))
          .sort((a, b) => b.amountMinor - a.amountMinor),
        byDay: Array.from(byDayMap.entries())
          .map(([date, amountMinor]) => ({ date, amountMinor }))
          .sort((a, b) => a.date.localeCompare(b.date)),
        settlements: transfers.map((t) => ({
          fromMemberId: t.fromMemberId,
          fromName: memberNameMap.get(t.fromMemberId) ?? t.fromMemberId,
          toMemberId: t.toMemberId,
          toName: memberNameMap.get(t.toMemberId) ?? t.toMemberId,
          amountMinor: t.amountMinor,
        })),
      };

      return { output };
    }
  );
}

/**
 * 7. ask_user
 */
export async function toolAskUser(workspaceId: string, rawInput: unknown) {
  const input = AskUserInputSchema.parse(rawInput);
  return executeTool(
    workspaceId,
    input.receiptId,
    'ask_user',
    input,
    async () => ({
      output: AskUserOutputSchema.parse({
        delivered: true,
        question: input.question,
        options: input.options,
      }),
    })
  );
}

/**
 * 8. update_receipt_field
 */
export async function toolUpdateReceiptField(rawInput: unknown) {
  const input = UpdateReceiptFieldInputSchema.parse(rawInput);
  const receipt = db
    .select()
    .from(receipts)
    .where(eq(receipts.id, input.receiptId))
    .get();
  if (!receipt) throw new Error(`Receipt not found: ${input.receiptId}`);

  return executeTool(
    receipt.workspaceId,
    receipt.id,
    'update_receipt_field',
    input,
    async () => {
      const now = new Date().toISOString();

      const fieldMap = {
        merchant: 'merchant',
        date: 'date',
        currency: 'currency',
        payment_method: 'paymentMethod',
        subtotal_minor: 'subtotalMinor',
        tax_minor: 'taxMinor',
        tip_minor: 'tipMinor',
        total_minor: 'totalMinor',
        category: 'category',
        category_reason: 'categoryReason',
        paid_by_member_id: 'paidByMemberId',
        notes: 'notes',
        status: 'status',
      } as const;

      const propKey = fieldMap[input.field];
      const oldValue = (receipt[propKey] ?? null) as string | number | null;

      await db.insert(editsLog).values({
        id: newId('edt'),
        receiptId: receipt.id,
        field: input.field,
        oldValue: oldValue !== null ? String(oldValue) : null,
        newValue: input.newValue !== null ? String(input.newValue) : null,
        reason: input.reason,
        actor: input.actor,
        createdAt: now,
      });

      const updatePayload: Record<string, unknown> = {
        [propKey]: input.newValue,
        updatedAt: now,
      };

      // Recompute totalBaseMinor if total_minor or currency changed
      const nextTotal =
        input.field === 'total_minor'
          ? (input.newValue as number | null)
          : receipt.totalMinor;
      const nextCurrency =
        input.field === 'currency'
          ? (input.newValue as string | null)?.toUpperCase()
          : receipt.currency?.toUpperCase();

      if (nextTotal !== null && nextCurrency && receipt.baseCurrency) {
        if (nextCurrency === receipt.baseCurrency.toUpperCase()) {
          updatePayload.totalBaseMinor = nextTotal;
        } else {
          const fx = db
            .select()
            .from(fxRates)
            .where(
              and(
                eq(fxRates.workspaceId, receipt.workspaceId),
                eq(fxRates.fromCurrency, nextCurrency),
                eq(fxRates.toCurrency, receipt.baseCurrency.toUpperCase())
              )
            )
            .get();
          if (fx) {
            updatePayload.totalBaseMinor = convertFxMinor(
              nextTotal,
              nextCurrency,
              receipt.baseCurrency,
              fx.rate
            );
          }
        }
      }

      await db
        .update(receipts)
        .set(updatePayload)
        .where(eq(receipts.id, receipt.id));

      // Resolve low_confidence flags for this field when a human/agent updates it
      await db
        .update(flags)
        .set({
          resolved: true,
          resolvedBy: input.actor,
          resolvedAt: now,
        })
        .where(
          and(
            eq(flags.receiptId, receipt.id),
            eq(flags.field, input.field),
            eq(flags.resolved, false)
          )
        );

      return {
        output: UpdateReceiptFieldOutputSchema.parse({
          receiptId: receipt.id,
          field: input.field,
          oldValue,
          newValue: input.newValue,
        }),
      };
    }
  );
}
