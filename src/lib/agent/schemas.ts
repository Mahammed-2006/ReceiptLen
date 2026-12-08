import { z } from 'zod';

export const CATEGORIES = [
  'Food',
  'Transport',
  'Lodging',
  'Groceries',
  'Fuel',
  'Entertainment',
  'Utilities',
  'Other',
] as const;

export const CategorySchema = z.enum(CATEGORIES);
export type Category = z.infer<typeof CategorySchema>;

export const FLAG_TYPES = [
  'low_confidence',
  'sum_mismatch',
  'date_anomaly',
  'missing_fx_rate',
  'possible_duplicate',
  'negative_total',
] as const;

export const FlagTypeSchema = z.enum(FLAG_TYPES);
export type FlagType = z.infer<typeof FlagTypeSchema>;

export const SPLIT_MODES = [
  'equal',
  'percentage',
  'shares',
  'exact',
  'only_these_people',
] as const;

export const SplitModeSchema = z.enum(SPLIT_MODES);

export const ConfidenceFieldSchema = <T extends z.ZodTypeAny>(valueSchema: T) =>
  z.object({
    value: valueSchema.nullable(),
    confidence: z.number().min(0).max(1),
  });

export const LineItemExtractionSchema = z.object({
  name: z.string(),
  quantity: z.number().positive().default(1),
  unit_price_minor: z.number().int(),
  total_minor: z.number().int(),
  confidence: z.number().min(0).max(1),
});

export const ExtractionOutputSchema = z.object({
  merchant: ConfidenceFieldSchema(z.string()),
  date: ConfidenceFieldSchema(z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.string())),
  currency: ConfidenceFieldSchema(z.string().min(3).max(3)),
  payment_method: ConfidenceFieldSchema(z.string()),
  subtotal_minor: ConfidenceFieldSchema(z.number().int()),
  tax_minor: ConfidenceFieldSchema(z.number().int()),
  tip_minor: ConfidenceFieldSchema(z.number().int()),
  total_minor: ConfidenceFieldSchema(z.number().int()),
  line_items: z.array(LineItemExtractionSchema).default([]),
  suggested_category: CategorySchema.default('Other'),
  category_reason: z.string().default('Categorized automatically.'),
  notes: z.string().nullable().default(null),
});

export type ExtractionOutput = z.infer<typeof ExtractionOutputSchema>;

// --- Tool Input / Output Schemas ---

export const ExtractReceiptInputSchema = z.object({
  workspaceId: z.string(),
  receiptId: z.string().optional(),
  rawText: z.string().optional(),
  imageBase64: z.string().optional(),
  mimeType: z.string().optional(),
  retryError: z.string().optional(),
});

export const ValidateReceiptInputSchema = z.object({
  receiptId: z.string(),
});

export const ValidateReceiptOutputSchema = z.object({
  valid: z.boolean(),
  errors: z.array(z.string()),
  flagsToRaise: z.array(
    z.object({
      type: FlagTypeSchema,
      field: z.string().nullable(),
      message: z.string(),
    })
  ),
});

export const CategorizeInputSchema = z.object({
  receiptId: z.string(),
  category: CategorySchema,
  reason: z.string().min(1),
});

export const CategorizeOutputSchema = z.object({
  receiptId: z.string(),
  category: CategorySchema,
  reason: z.string(),
});

export const FindDuplicatesInputSchema = z.object({
  receiptId: z.string(),
});

export const FindDuplicatesOutputSchema = z.object({
  isDuplicate: z.boolean(),
  candidateReceiptIds: z.array(z.string()),
  matchReason: z.string().optional(),
});

export const SetSplitInputSchema = z.object({
  receiptId: z.string(),
  mode: SplitModeSchema,
  paidByMemberId: z.string(),
  participants: z
    .array(
      z.object({
        memberId: z.string(),
        value: z.number().optional(),
      })
    )
    .min(1),
  lineItemId: z.string().optional(),
});

export const SetSplitOutputSchema = z.object({
  receiptId: z.string(),
  allocations: z.array(
    z.object({
      memberId: z.string(),
      amountMinor: z.number().int(),
    })
  ),
  totalAllocatedMinor: z.number().int(),
});

export const BuildReportInputSchema = z.object({
  workspaceId: z.string(),
});

export const AskUserInputSchema = z.object({
  question: z.string().min(1),
  options: z.array(z.string()).optional(),
  receiptId: z.string().optional(),
});

export const AskUserOutputSchema = z.object({
  delivered: z.literal(true),
  question: z.string(),
  options: z.array(z.string()).optional(),
});

export const UpdatableFieldSchema = z.enum([
  'merchant',
  'date',
  'currency',
  'payment_method',
  'subtotal_minor',
  'tax_minor',
  'tip_minor',
  'total_minor',
  'category',
  'category_reason',
  'paid_by_member_id',
  'notes',
  'status',
]);

export const UpdateReceiptFieldInputSchema = z.object({
  receiptId: z.string(),
  field: UpdatableFieldSchema,
  newValue: z.union([z.string(), z.number(), z.null()]),
  reason: z.string().min(1),
  actor: z.string().default('agent'),
});

export const UpdateReceiptFieldOutputSchema = z.object({
  receiptId: z.string(),
  field: z.string(),
  oldValue: z.union([z.string(), z.number(), z.null()]),
  newValue: z.union([z.string(), z.number(), z.null()]),
});
