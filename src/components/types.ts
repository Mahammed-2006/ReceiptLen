export interface Member {
  id: string;
  workspaceId: string;
  name: string;
  email: string | null;
}

export interface LineItem {
  id: string;
  receiptId: string;
  name: string;
  quantity: number;
  unitPriceMinor: number;
  totalMinor: number;
  confidence: number;
}

export interface SplitRow {
  id: string;
  receiptId: string;
  lineItemId: string | null;
  memberId: string;
  mode: string;
  shareValue: number | null;
  amountMinor: number;
}

export interface FlagRow {
  id: string;
  receiptId: string;
  type: string;
  field: string | null;
  message: string;
  resolved: boolean;
}

export interface EditLogRow {
  id: string;
  receiptId: string;
  field: string;
  oldValue: string | null;
  newValue: string | null;
  reason: string;
  actor: string;
  createdAt: string;
}

export interface Receipt {
  id: string;
  workspaceId: string;
  paidByMemberId: string | null;
  merchant: string | null;
  date: string | null;
  currency: string | null;
  paymentMethod: string | null;
  subtotalMinor: number | null;
  taxMinor: number | null;
  tipMinor: number | null;
  totalMinor: number | null;
  baseCurrency: string | null;
  totalBaseMinor: number | null;
  category: string;
  categoryReason: string | null;
  status: string;
  sourceType: string;
  rawText: string | null;
  confidenceJson: string | null;
  notes: string | null;
  lineItems: LineItem[];
  splits: SplitRow[];
  flags: FlagRow[];
  edits: EditLogRow[];
}

export interface FxRate {
  id: string;
  workspaceId: string;
  fromCurrency: string;
  toCurrency: string;
  rate: number;
}

export interface Workspace {
  id: string;
  name: string;
  baseCurrency: string;
  retainImages: boolean;
}

export interface ReportData {
  workspaceId: string;
  workspaceName: string;
  baseCurrency: string;
  receiptCount: number;
  totalMinor: number;
  byPerson: {
    memberId: string;
    name: string;
    paidMinor: number;
    owedMinor: number;
    netBalanceMinor: number;
  }[];
  byCategory: { category: string; amountMinor: number }[];
  byDay: { date: string; amountMinor: number }[];
  settlements: {
    fromMemberId: string;
    fromName: string;
    toMemberId: string;
    toName: string;
    amountMinor: number;
  }[];
}

export function formatMoney(amountMinor: number | null | undefined, currency = 'USD'): string {
  if (amountMinor === null || amountMinor === undefined) return '—';
  const code = (currency || 'USD').toUpperCase();
  const zeroDec = ['JPY', 'KRW', 'VND', 'CLP', 'ISK', 'UGX', 'RWF'].includes(code);
  const decimals = zeroDec ? 0 : 2;
  const val = amountMinor / Math.pow(10, decimals);
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(val);
  } catch {
    return `${code} ${val.toFixed(decimals)}`;
  }
}
