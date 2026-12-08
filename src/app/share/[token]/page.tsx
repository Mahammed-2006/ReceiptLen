'use client';

import React, { useEffect, useState } from 'react';
import { ReportData, formatMoney } from '@/components/types';

interface SharedReceipt {
  id: string;
  date: string | null;
  merchant: string | null;
  category: string;
  paidBy: string;
  currency: string | null;
  totalMinor: number | null;
  totalBaseMinor: number | null;
  status: string;
}

export default function ShareReportPage({
  params,
}: {
  params: { token: string };
}) {
  const [data, setData] = useState<{
    report: ReportData;
    receipts: SharedReceipt[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/share/${params.token}`)
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Unable to load report');
        setData(json);
      })
      .catch((err) => setError(err.message));
  }, [params.token]);

  if (error) {
    return (
      <div className="mx-auto max-w-2xl p-8 text-center">
        <h1 className="text-xl font-bold text-slate-900 mb-2">Report Unavailable</h1>
        <p className="text-sm text-rose-600">{error}</p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="mx-auto max-w-2xl p-8 text-center text-sm text-slate-500">
        Loading shared expense report...
      </div>
    );
  }

  const { report, receipts } = data;

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 space-y-6">
      <div className="border-b border-slate-200 pb-4">
        <span className="text-xs font-semibold uppercase tracking-wider text-teal-700">
          ReceiptLens Read-Only Report
        </span>
        <h1 className="text-2xl font-bold text-slate-900 mt-1">
          {report.workspaceName}
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Total: <strong>{formatMoney(report.totalMinor, report.baseCurrency)}</strong> across{' '}
          {report.receiptCount} receipts
        </p>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="font-semibold text-slate-900 mb-3">Who Owes Whom</h2>
        {report.settlements.length === 0 ? (
          <p className="text-sm text-slate-500">All balances settled.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {report.settlements.map((s, idx) => (
              <li
                key={idx}
                className="flex justify-between rounded-lg bg-slate-50 px-3 py-2 border border-slate-200"
              >
                <span>
                  <strong>{s.fromName}</strong> pays <strong>{s.toName}</strong>
                </span>
                <span className="font-bold text-teal-700">
                  {formatMoney(s.amountMinor, report.baseCurrency)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5 overflow-x-auto">
        <h2 className="font-semibold text-slate-900 mb-3">Receipts</h2>
        <table className="w-full text-sm text-left">
          <thead className="border-b border-slate-200 text-slate-500">
            <tr>
              <th className="py-2">Date</th>
              <th className="py-2">Merchant</th>
              <th className="py-2">Category</th>
              <th className="py-2">Paid By</th>
              <th className="py-2 text-right">Amount ({report.baseCurrency})</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {receipts.map((r) => (
              <tr key={r.id}>
                <td className="py-2">{r.date ?? '—'}</td>
                <td className="py-2 font-medium">{r.merchant ?? '—'}</td>
                <td className="py-2">{r.category}</td>
                <td className="py-2">{r.paidBy}</td>
                <td className="py-2 text-right font-medium">
                  {formatMoney(r.totalBaseMinor ?? r.totalMinor, report.baseCurrency)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
