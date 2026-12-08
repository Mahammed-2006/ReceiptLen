'use client';

import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, History, GitMerge } from 'lucide-react';
import { Member, Receipt, formatMoney } from './types';

interface ReviewQueueProps {
  receipts: Receipt[];
  members: Member[];
  onRefresh: () => Promise<void>;
}

const CATEGORIES = [
  'Food',
  'Transport',
  'Lodging',
  'Groceries',
  'Fuel',
  'Entertainment',
  'Utilities',
  'Other',
];

export function ReviewQueue({ receipts, members, onRefresh }: ReviewQueueProps) {
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const activeReceipts = receipts.filter((r) => r.status !== 'merged');
  const queue = showAll
    ? activeReceipts
    : activeReceipts.filter(
        (r) =>
          r.status === 'needs_review' ||
          r.flags.some((f) => !f.resolved)
      );

  const saveField = async (
    receiptId: string,
    field: string,
    newValue: string | number | null,
    reason = 'Inline edit in Review Queue'
  ) => {
    setSavingId(receiptId);
    try {
      await fetch(`/api/receipts/${receiptId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_field',
          field,
          newValue,
          reason,
          actor: 'user',
        }),
      });
      await onRefresh();
    } finally {
      setSavingId(null);
    }
  };

  const approveReceipt = async (receiptId: string) => {
    setSavingId(receiptId);
    try {
      await fetch(`/api/receipts/${receiptId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve', actor: 'user' }),
      });
      await onRefresh();
    } finally {
      setSavingId(null);
    }
  };

  const mergeDuplicate = async (receiptId: string, targetReceiptId: string) => {
    setSavingId(receiptId);
    try {
      await fetch(`/api/receipts/${receiptId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'merge_duplicate',
          targetReceiptId,
          actor: 'user',
        }),
      });
      await onRefresh();
    } finally {
      setSavingId(null);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'j') {
      if ((e.target as HTMLElement).tagName === 'INPUT' || (e.target as HTMLElement).tagName === 'SELECT') return;
      e.preventDefault();
      setSelectedIdx((i) => Math.min(queue.length - 1, i + 1));
    } else if (e.key === 'ArrowUp' || e.key === 'k') {
      if ((e.target as HTMLElement).tagName === 'INPUT' || (e.target as HTMLElement).tagName === 'SELECT') return;
      e.preventDefault();
      setSelectedIdx((i) => Math.max(0, i - 1));
    }
  };

  return (
    <div className="space-y-4" onKeyDown={handleKeyDown}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Review Queue ({queue.length})
          </h2>
          <p className="text-sm text-slate-500">
            Low-confidence fields (&lt;75%) are highlighted in amber. Every edit is logged in{' '}
            <code className="text-xs bg-slate-100 px-1 py-0.5 rounded">edits_log</code>. Use ↑/↓ or J/K to navigate.
          </p>
        </div>
        <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={showAll}
            onChange={(e) => setShowAll(e.target.checked)}
            className="rounded border-stone-300 text-teal-700 accent-teal-700"
          />
          Show approved receipts too
        </label>
      </div>

      {queue.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
          <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-500 mb-2" />
          <p className="font-medium text-slate-900">Review queue is clear!</p>
          <p className="text-sm text-slate-500">All receipts have been verified or approved.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {queue.map((r, idx) => {
            let conf: Record<string, number> = {};
            try {
              conf = r.confidenceJson ? JSON.parse(r.confidenceJson) : {};
            } catch {
              conf = {};
            }
            const openFlags = r.flags.filter((f) => !f.resolved);
            const dupFlag = openFlags.find((f) => f.type === 'possible_duplicate');
            const otherCandidates = activeReceipts.filter((other) => other.id !== r.id);

            const fieldClass = (fieldKey: string) => {
              const c = conf[fieldKey];
              const isLow = typeof c === 'number' && c < 0.75;
              return `w-full rounded-lg border px-2.5 py-1.5 text-sm ${
                isLow
                  ? 'border-amber-400 bg-amber-50 text-amber-950 font-medium'
                  : 'border-slate-300 bg-white'
              }`;
            };

            return (
              <div
                key={r.id}
                tabIndex={0}
                onFocus={() => setSelectedIdx(idx)}
                className={`rounded-xl border bg-white p-5 shadow-sm transition ${
                  selectedIdx === idx ? 'border-teal-500 ring-1 ring-teal-200' : 'border-stone-200'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-semibold text-slate-900">
                        {r.merchant || 'Unnamed Receipt'}
                      </h3>
                      <span className="text-xs text-slate-400 font-mono">{r.id}</span>
                    </div>
                    {r.categoryReason && (
                      <p className="text-xs text-slate-500 mt-0.5">{r.categoryReason}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {dupFlag && otherCandidates.length > 0 && (
                      <button
                        type="button"
                        disabled={savingId === r.id}
                        onClick={() => mergeDuplicate(r.id, otherCandidates[0].id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                      >
                        <GitMerge className="h-3.5 w-3.5" />
                        Merge Duplicate
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={savingId === r.id}
                      onClick={() => approveReceipt(r.id)}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Approve
                    </button>
                  </div>
                </div>

                {openFlags.length > 0 && (
                  <div className="mb-4 space-y-1.5">
                    {openFlags.map((f) => (
                      <div
                        key={f.id}
                        className="flex items-start gap-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900"
                      >
                        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
                        <div>
                          <span className="font-semibold uppercase tracking-wide mr-1.5">
                            [{f.type}]
                          </span>
                          {f.message}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Merchant {conf.merchant !== undefined && `(${Math.round(conf.merchant * 100)}%)`}
                    </label>
                    <input
                      type="text"
                      defaultValue={r.merchant ?? ''}
                      onBlur={(e) => {
                        if (e.target.value !== (r.merchant ?? '')) {
                          saveField(r.id, 'merchant', e.target.value);
                        }
                      }}
                      className={fieldClass('merchant')}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Date {conf.date !== undefined && `(${Math.round(conf.date * 100)}%)`}
                    </label>
                    <input
                      type="text"
                      defaultValue={r.date ?? ''}
                      placeholder="YYYY-MM-DD"
                      onBlur={(e) => {
                        if (e.target.value !== (r.date ?? '')) {
                          saveField(r.id, 'date', e.target.value);
                        }
                      }}
                      className={fieldClass('date')}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Currency
                    </label>
                    <input
                      type="text"
                      maxLength={3}
                      defaultValue={r.currency ?? 'USD'}
                      onBlur={(e) => {
                        const up = e.target.value.toUpperCase();
                        if (up !== (r.currency ?? '')) {
                          saveField(r.id, 'currency', up);
                        }
                      }}
                      className={fieldClass('currency')}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Category
                    </label>
                    <select
                      value={r.category}
                      onChange={(e) => saveField(r.id, 'category', e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                    >
                      {CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Subtotal (minor)
                    </label>
                    <input
                      type="number"
                      defaultValue={r.subtotalMinor ?? ''}
                      onBlur={(e) => {
                        const v = e.target.value === '' ? null : Number(e.target.value);
                        if (v !== r.subtotalMinor) {
                          saveField(r.id, 'subtotal_minor', v);
                        }
                      }}
                      className={fieldClass('subtotal_minor')}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Tax (minor)
                    </label>
                    <input
                      type="number"
                      defaultValue={r.taxMinor ?? ''}
                      onBlur={(e) => {
                        const v = e.target.value === '' ? null : Number(e.target.value);
                        if (v !== r.taxMinor) {
                          saveField(r.id, 'tax_minor', v);
                        }
                      }}
                      className={fieldClass('tax_minor')}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Tip (minor)
                    </label>
                    <input
                      type="number"
                      defaultValue={r.tipMinor ?? ''}
                      onBlur={(e) => {
                        const v = e.target.value === '' ? null : Number(e.target.value);
                        if (v !== r.tipMinor) {
                          saveField(r.id, 'tip_minor', v);
                        }
                      }}
                      className={fieldClass('tip_minor')}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Total ({formatMoney(r.totalMinor, r.currency ?? 'USD')})
                    </label>
                    <input
                      type="number"
                      defaultValue={r.totalMinor ?? ''}
                      onBlur={(e) => {
                        const v = e.target.value === '' ? null : Number(e.target.value);
                        if (v !== r.totalMinor) {
                          saveField(r.id, 'total_minor', v);
                        }
                      }}
                      className={fieldClass('total_minor')}
                    />
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-slate-500">Paid by:</span>
                    <select
                      value={r.paidByMemberId ?? ''}
                      onChange={(e) =>
                        saveField(r.id, 'paid_by_member_id', e.target.value, 'Changed payer')
                      }
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                    >
                      {members.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  {r.edits.length > 0 && (
                    <details className="text-xs text-slate-600">
                      <summary className="cursor-pointer inline-flex items-center gap-1 font-medium text-slate-700">
                        <History className="h-3.5 w-3.5" />
                        Audit log ({r.edits.length} edit{r.edits.length === 1 ? '' : 's'})
                      </summary>
                      <ul className="mt-2 space-y-1 bg-slate-50 p-2 rounded border border-slate-200">
                        {r.edits.map((ed) => (
                          <li key={ed.id}>
                            <span className="font-mono font-semibold">{ed.field}</span>:{' '}
                            {ed.oldValue ?? 'null'} → {ed.newValue ?? 'null'} ({ed.actor}: {ed.reason})
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
