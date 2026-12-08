import { sqliteTable, text, integer, real } from 'drizzle-orm/sqlite-core';

export const workspaces = sqliteTable('workspaces', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  baseCurrency: text('base_currency').notNull().default('USD'),
  retainImages: integer('retain_images', { mode: 'boolean' }).notNull().default(true),
  createdAt: text('created_at').notNull(),
});

export const members = sqliteTable('members', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  email: text('email'),
  createdAt: text('created_at').notNull(),
});

export const receipts = sqliteTable('receipts', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  paidByMemberId: text('paid_by_member_id').references(() => members.id, {
    onDelete: 'set null',
  }),
  merchant: text('merchant'),
  merchantRaw: text('merchant_raw'),
  date: text('date'), // ISO YYYY-MM-DD
  currency: text('currency'), // ISO 4217
  paymentMethod: text('payment_method'),
  subtotalMinor: integer('subtotal_minor'),
  taxMinor: integer('tax_minor'),
  tipMinor: integer('tip_minor'),
  totalMinor: integer('total_minor'),
  baseCurrency: text('base_currency'),
  totalBaseMinor: integer('total_base_minor'),
  category: text('category').notNull().default('Other'),
  categoryReason: text('category_reason'),
  status: text('status').notNull().default('pending'), // pending | needs_review | approved | merged
  sourceType: text('source_type').notNull().default('text'), // image | pdf | text
  rawText: text('raw_text'),
  imageData: text('image_data'),
  imageHash: text('image_hash'),
  confidenceJson: text('confidence_json'),
  notes: text('notes'),
  mergedIntoId: text('merged_into_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const lineItems = sqliteTable('line_items', {
  id: text('id').primaryKey(),
  receiptId: text('receipt_id')
    .notNull()
    .references(() => receipts.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  quantity: real('quantity').notNull().default(1),
  unitPriceMinor: integer('unit_price_minor').notNull(),
  totalMinor: integer('total_minor').notNull(),
  confidence: real('confidence').notNull().default(1),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const splits = sqliteTable('splits', {
  id: text('id').primaryKey(),
  receiptId: text('receipt_id')
    .notNull()
    .references(() => receipts.id, { onDelete: 'cascade' }),
  lineItemId: text('line_item_id').references(() => lineItems.id, {
    onDelete: 'cascade',
  }),
  memberId: text('member_id')
    .notNull()
    .references(() => members.id, { onDelete: 'cascade' }),
  mode: text('mode').notNull().default('equal'), // equal | percentage | shares | exact | only_these_people
  shareValue: real('share_value'),
  amountMinor: integer('amount_minor').notNull(),
  createdAt: text('created_at').notNull(),
});

export const flags = sqliteTable('flags', {
  id: text('id').primaryKey(),
  receiptId: text('receipt_id')
    .notNull()
    .references(() => receipts.id, { onDelete: 'cascade' }),
  type: text('type').notNull(), // low_confidence | sum_mismatch | date_anomaly | missing_fx_rate | possible_duplicate | negative_total
  field: text('field'),
  message: text('message').notNull(),
  resolved: integer('resolved', { mode: 'boolean' }).notNull().default(false),
  resolvedBy: text('resolved_by'),
  resolvedAt: text('resolved_at'),
  createdAt: text('created_at').notNull(),
});

export const editsLog = sqliteTable('edits_log', {
  id: text('id').primaryKey(),
  receiptId: text('receipt_id')
    .notNull()
    .references(() => receipts.id, { onDelete: 'cascade' }),
  field: text('field').notNull(),
  oldValue: text('old_value'),
  newValue: text('new_value'),
  reason: text('reason').notNull(),
  actor: text('actor').notNull().default('agent'),
  createdAt: text('created_at').notNull(),
});

export const fxRates = sqliteTable('fx_rates', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  fromCurrency: text('from_currency').notNull(),
  toCurrency: text('to_currency').notNull(),
  rate: real('rate').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const agentRuns = sqliteTable('agent_runs', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  receiptId: text('receipt_id'),
  toolName: text('tool_name').notNull(),
  inputJson: text('input_json').notNull(),
  outputJson: text('output_json').notNull(),
  tokensUsed: integer('tokens_used').notNull().default(0),
  latencyMs: integer('latency_ms').notNull().default(0),
  status: text('status').notNull().default('success'), // success | error
  errorMessage: text('error_message'),
  createdAt: text('created_at').notNull(),
});

export const shareLinks = sqliteTable('share_links', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  token: text('token').notNull().unique(),
  createdAt: text('created_at').notNull(),
  expiresAt: text('expires_at'),
});
