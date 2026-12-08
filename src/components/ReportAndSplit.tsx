'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Download, Printer, Share2, ArrowRight, Check } from 'lucide-react';
import { Member, Receipt, FxRate, ReportData, formatMoney } from './types';

interface ReportAndSplitProps {
  workspaceId: string;
  baseCurrency: string;
  members: Member[];
  receipts: Receipt[];
  fxRates: FxRate[];
  onRefresh: () => Promise<void>;
}

export function ReportAndSplit({
  workspaceId,
  baseCurrency,
  members,
  receipts,
  fxRates,
  onRefresh,
}: ReportAndSplitProps) {
  const [report, setReport] = useState<ReportData | null>(null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Split editor state
  const activeReceipts = receipts.filter((r) => r.status !== 'merged');
  const [selectedReceiptId, setSelectedReceiptId] = useState<string>(
    activeReceipts[0]?.id ?? ''
  );
  const [splitMode, setSplitMode] = useState<
    'equal' | 'percentage' | 'shares' | 'exact' | 'only_these_people'
  >('equal');
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>(
    members.map((m) => m.id)
  );
  const [memberValues, setMemberValues] = useState<Record<string, number>>({});
  const [splitMsg, setSplitMsg] = useState<string | null>(null);

  // FX Rate form
  const [fxFrom, setFxFrom] = useState('EUR');
  const [fxRateVal, setFxRateVal] = useState('1.10');

  const loadReport = useCallback(async () => {
    const res = await fetch(`/api/workspaces/${workspaceId}/report`);
    if (res.ok) {
      const data = await res.json();
      setReport(data.report);
    }
  }, [workspaceId]);

  useEffect(() => {
    loadReport();
  }, [loadReport, receipts]);

  useEffect(() => {
    if (!selectedReceiptId && activeReceipts.length > 0) {
      setSelectedReceiptId(activeReceipts[0].id);
    }
  }, [activeReceipts, selectedReceiptId]);

  const applySplit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedReceiptId) return;
    const receipt = activeReceipts.find((r) => r.id === selectedReceiptId);
    if (!receipt) return;

    const participants =
      splitMode === 'equal'
        ? members.map((m) => ({ memberId: m.id }))
        : selectedMemberIds.map((id) => ({
            memberId: id,
            value: memberValues[id] ?? (splitMode === 'shares' ? 1 : 0),
          }));

    const res = await fetch(`/api/receipts/${selectedReceiptId}/split`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: splitMode,
        paidByMemberId: receipt.paidByMemberId ?? members[0]?.id,
        participants,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setSplitMsg(`Error: ${data.error}`);
      return;
    }
    setSplitMsg(`Split updated for ${receipt.merchant ?? receipt.id}.`);
    await onRefresh();
    await loadReport();
  };

  const createShareLink = async () => {
    const res = await fetch(`/api/workspaces/${workspaceId}/share`, {
      method: 'POST',
    });
    if (res.ok) {
      const data = await res.json();
      const url = `${window.location.origin}/share/${data.link.token}`;
      setShareUrl(url);
      await navigator.clipboard?.writeText(url).catch(() => {});
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };

  const saveFxRate = async (e: React.FormEvent) => {
    e.preventDefault();
    const rateNum = Number(fxRateVal);
    if (!fxFrom.trim() || !Number.isFinite(rateNum) || rateNum <= 0) return;
    await fetch(`/api/workspaces/${workspaceId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'upsert_fx',
        fromCurrency: fxFrom.trim().toUpperCase(),
        toCurrency: baseCurrency,
        rate: rateNum,
      }),
    });
    await onRefresh();
    await loadReport();
  };

  return (
    <div className="space-y-6">
      {/* Export & Share Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Expense Report &amp; Settlement
          </h2>
          {report && (
            <p className="text-sm text-slate-500">
              Total: <strong className="text-slate-900">{formatMoney(report.totalMinor, report.baseCurrency)}</strong> across {report.receiptCount} receipts
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={`/api/workspaces/${workspaceId}/report?format=csv`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-4 w-4" />
            CSV
          </a>
          <a
            href={`/api/workspaces/${workspaceId}/report?format=html`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <Printer className="h-4 w-4" />
            Print HTML
          </a>
          <button
            type="button"
            onClick={createShareLink}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-teal-800"
          >
            {copied ? <Check className="h-4 w-4" /> : <Share2 className="h-4 w-4" />}
            {copied ? 'Link Copied!' : 'Share Read-Only Link'}
          </button>
        </div>
      </div>

      {shareUrl && (
        <div className="rounded-lg bg-teal-50 border border-teal-200 p-3 text-sm text-teal-900 flex flex-wrap items-center justify-between gap-2">
          <span>
            Read-only share URL:{' '}
            <a href={shareUrl} target="_blank" rel="noreferrer" className="underline font-mono">
              {shareUrl}
            </a>
          </span>
        </div>
      )}

      {/* Settlement Transfers */}
      {report && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="font-semibold text-slate-900 mb-3">
              Who Owes Whom (Minimal Transfers)
            </h3>
            {report.settlements.length === 0 ? (
              <p className="text-sm text-slate-500">All balances are settled.</p>
            ) : (
              <ul className="space-y-2.5">
                {report.settlements.map((s, idx) => (
                  <li
                    key={idx}
                    className="flex items-center justify-between rounded-lg bg-slate-50 border border-slate-200 px-4 py-2.5 text-sm"
                  >
                    <span className="flex items-center gap-2 font-medium text-slate-900">
                      {s.fromName}
                      <ArrowRight className="h-4 w-4 text-slate-400" />
                      {s.toName}
                    </span>
                    <span className="font-bold text-teal-700">
                      {formatMoney(s.amountMinor, report.baseCurrency)}
                    </span>
                  </li>
                ))}
              </ul>
            )}

            <h4 className="font-semibold text-slate-800 mt-5 mb-2 text-sm">
              Member Balances
            </h4>
            <table className="w-full text-sm text-left">
              <thead className="text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-1.5">Member</th>
                  <th className="py-1.5">Paid</th>
                  <th className="py-1.5">Share</th>
                  <th className="py-1.5 text-right">Net</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.byPerson.map((p) => (
                  <tr key={p.memberId}>
                    <td className="py-2 font-medium">{p.name}</td>
                    <td className="py-2">{formatMoney(p.paidMinor, report.baseCurrency)}</td>
                    <td className="py-2">{formatMoney(p.owedMinor, report.baseCurrency)}</td>
                    <td
                      className={`py-2 text-right font-semibold ${
                        p.netBalanceMinor > 0
                          ? 'text-emerald-700'
                          : p.netBalanceMinor < 0
                            ? 'text-rose-700'
                            : 'text-slate-500'
                      }`}
                    >
                      {formatMoney(p.netBalanceMinor, report.baseCurrency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Category & Day Breakdown + FX Table */}
          <div className="space-y-6">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h3 className="font-semibold text-slate-900 mb-3">Totals by Category</h3>
              <div className="space-y-2">
                {report.byCategory.map((c) => (
                  <div key={c.category} className="flex justify-between text-sm">
                    <span className="text-slate-700">{c.category}</span>
                    <span className="font-medium">
                      {formatMoney(c.amountMinor, report.baseCurrency)}
                    </span>
                  </div>
                ))}
              </div>
              <h4 className="font-semibold text-slate-900 mt-5 mb-2 text-sm">
                Totals by Day
              </h4>
              <div className="space-y-1.5">
                {report.byDay.map((d) => (
                  <div key={d.date} className="flex justify-between text-sm">
                    <span className="text-slate-600">{d.date}</span>
                    <span className="font-medium">
                      {formatMoney(d.amountMinor, report.baseCurrency)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h3 className="font-semibold text-slate-900 mb-2">
                FX Rates (Local Table → {baseCurrency})
              </h3>
              <form onSubmit={saveFxRate} className="flex items-center gap-2 mb-3">
                <input
                  type="text"
                  maxLength={3}
                  value={fxFrom}
                  onChange={(e) => setFxFrom(e.target.value)}
                  className="w-20 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm uppercase"
                  placeholder="EUR"
                />
                <span className="text-sm text-slate-500">→ {baseCurrency} =</span>
                <input
                  type="number"
                  step="0.0001"
                  value={fxRateVal}
                  onChange={(e) => setFxRateVal(e.target.value)}
                  className="w-24 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-800"
                >
                  Save Rate
                </button>
              </form>
              <div className="flex flex-wrap gap-2">
                {fxRates.map((fx) => (
                  <span
                    key={fx.id}
                    className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700"
                  >
                    1 {fx.fromCurrency} = {fx.rate} {fx.toCurrency}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Split Editor */}
      {activeReceipts.length > 0 && (
        <form
          onSubmit={applySplit}
          className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
        >
          <h3 className="font-semibold text-slate-900">Customize Receipt Split</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Receipt
              </label>
              <select
                value={selectedReceiptId}
                onChange={(e) => setSelectedReceiptId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {activeReceipts.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.merchant ?? r.id} ({formatMoney(r.totalBaseMinor ?? r.totalMinor, baseCurrency)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Split Mode
              </label>
              <select
                value={splitMode}
                onChange={(e) =>
                  setSplitMode(
                    e.target.value as
                      | 'equal'
                      | 'percentage'
                      | 'shares'
                      | 'exact'
                      | 'only_these_people'
                  )
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="equal">Equal (all members)</option>
                <option value="only_these_people">Only these people</option>
                <option value="percentage">Percentage (must sum to 100)</option>
                <option value="shares">Shares (weights)</option>
                <option value="exact">Exact minor units</option>
              </select>
            </div>
          </div>

          {splitMode !== 'equal' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {members.map((m) => {
                const checked = selectedMemberIds.includes(m.id);
                return (
                  <div
                    key={m.id}
                    className="flex items-center justify-between rounded-lg border border-slate-200 p-2.5 text-sm"
                  >
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedMemberIds((p) => [...p, m.id]);
                          } else {
                            setSelectedMemberIds((p) => p.filter((x) => x !== m.id));
                          }
                        }}
                      />
                      {m.name}
                    </label>
                    {checked && splitMode !== 'only_these_people' && (
                      <input
                        type="number"
                        placeholder={splitMode === 'percentage' ? '%' : splitMode === 'shares' ? '1' : 'cents'}
                        value={memberValues[m.id] ?? ''}
                        onChange={(e) =>
                          setMemberValues((prev) => ({
                            ...prev,
                            [m.id]: Number(e.target.value),
                          }))
                        }
                        className="w-20 rounded border border-slate-300 px-2 py-1 text-xs"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {splitMsg && <p className="text-sm text-teal-700 font-medium">{splitMsg}</p>}

          <div className="flex justify-end">
            <button
              type="submit"
              className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
            >
              Save Split
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
