import { NextRequest, NextResponse } from 'next/server';
import { eq, and, ne } from 'drizzle-orm';
import { db, receipts, members } from '@/db';
import { toolBuildReport } from '@/lib/agent/tools';
import { formatMinor } from '@/lib/money';

function escapeCsv(val: string | number | null | undefined): string {
  const str = val === null || val === undefined ? '' : String(val);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const format = req.nextUrl.searchParams.get('format') || 'json';
    const report = await toolBuildReport({ workspaceId: params.id });

    const wsMembers = db
      .select()
      .from(members)
      .where(eq(members.workspaceId, params.id))
      .all();
    const memberMap = new Map(wsMembers.map((m) => [m.id, m.name]));

    const activeReceipts = db
      .select()
      .from(receipts)
      .where(
        and(eq(receipts.workspaceId, params.id), ne(receipts.status, 'merged'))
      )
      .all();

    if (format === 'csv') {
      const header = [
        'Receipt ID',
        'Date',
        'Merchant',
        'Category',
        'Paid By',
        'Original Currency',
        'Original Total',
        `Base Total (${report.baseCurrency})`,
        'Status',
      ].join(',');

      const rows = activeReceipts.map((r) =>
        [
          escapeCsv(r.id),
          escapeCsv(r.date),
          escapeCsv(r.merchant),
          escapeCsv(r.category),
          escapeCsv(
            r.paidByMemberId ? memberMap.get(r.paidByMemberId) ?? r.paidByMemberId : ''
          ),
          escapeCsv(r.currency),
          escapeCsv(
            r.totalMinor !== null
              ? formatMinor(r.totalMinor, r.currency ?? report.baseCurrency)
              : ''
          ),
          escapeCsv(
            r.totalBaseMinor !== null
              ? formatMinor(r.totalBaseMinor, report.baseCurrency)
              : ''
          ),
          escapeCsv(r.status),
        ].join(',')
      );

      const settlementRows = [
        '',
        'SETTLEMENT TRANSFERS',
        'From,To,Amount',
        ...report.settlements.map((s) =>
          [
            escapeCsv(s.fromName),
            escapeCsv(s.toName),
            escapeCsv(formatMinor(s.amountMinor, report.baseCurrency)),
          ].join(',')
        ),
      ];

      const csv = [header, ...rows, ...settlementRows].join('\n');
      return new NextResponse(csv, {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="receiptlens-${params.id}.csv"`,
        },
      });
    }

    if (format === 'html') {
      const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>ReceiptLens Report — ${report.workspaceName}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 900px; margin: 2rem auto; color: #111827; padding: 0 1rem; }
    h1, h2 { margin-bottom: 0.5rem; }
    table { width: 100%; border-collapse: collapse; margin: 1rem 0 2rem; font-size: 0.9rem; }
    th, td { border: 1px solid #e5e7eb; padding: 0.5rem 0.75rem; text-align: left; }
    th { background: #f9fafb; font-weight: 600; }
    .meta { color: #6b7280; font-size: 0.9rem; margin-bottom: 1.5rem; }
    @media print { body { margin: 0; } }
  </style>
</head>
<body>
  <h1>${report.workspaceName} — Expense Report</h1>
  <p class="meta">Total: <strong>${formatMinor(report.totalMinor, report.baseCurrency)}</strong> across ${report.receiptCount} receipts (${report.baseCurrency})</p>

  <h2>Who Owes Whom (Settlement)</h2>
  <table>
    <thead><tr><th>From</th><th>To</th><th>Amount</th></tr></thead>
    <tbody>
      ${
        report.settlements.length === 0
          ? '<tr><td colspan="3">All settled up!</td></tr>'
          : report.settlements
              .map(
                (s) =>
                  `<tr><td>${s.fromName}</td><td>${s.toName}</td><td><strong>${formatMinor(s.amountMinor, report.baseCurrency)}</strong></td></tr>`
              )
              .join('')
      }
    </tbody>
  </table>

  <h2>Member Balances</h2>
  <table>
    <thead><tr><th>Member</th><th>Paid</th><th>Share Owed</th><th>Net Balance</th></tr></thead>
    <tbody>
      ${report.byPerson
        .map(
          (p) =>
            `<tr><td>${p.name}</td><td>${formatMinor(p.paidMinor, report.baseCurrency)}</td><td>${formatMinor(p.owedMinor, report.baseCurrency)}</td><td>${formatMinor(p.netBalanceMinor, report.baseCurrency)}</td></tr>`
        )
        .join('')}
    </tbody>
  </table>

  <h2>Receipts</h2>
  <table>
    <thead><tr><th>Date</th><th>Merchant</th><th>Category</th><th>Paid By</th><th>Total (${report.baseCurrency})</th><th>Status</th></tr></thead>
    <tbody>
      ${activeReceipts
        .map(
          (r) =>
            `<tr><td>${r.date ?? '—'}</td><td>${r.merchant ?? '—'}</td><td>${r.category}</td><td>${r.paidByMemberId ? memberMap.get(r.paidByMemberId) ?? '—' : '—'}</td><td>${formatMinor(r.totalBaseMinor ?? r.totalMinor ?? 0, report.baseCurrency)}</td><td>${r.status}</td></tr>`
        )
        .join('')}
    </tbody>
  </table>
</body>
</html>`;
      return new NextResponse(html, {
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }

    return NextResponse.json({ report });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to build report' },
      { status: 400 }
    );
  }
}
