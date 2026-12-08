'use client';

import React, { useState, useRef } from 'react';
import { Upload, FileText, AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import { Member, Receipt, formatMoney } from './types';

interface UploadPanelProps {
  workspaceId: string;
  baseCurrency: string;
  members: Member[];
  receipts: Receipt[];
  onRefresh: () => Promise<void>;
  onOpenReview: () => void;
}

const SAMPLE_TEXT = `BISTRO VERDE
142 Market St, San Francisco, CA
Date: 2026-11-18
2x Truffle Pasta        $36.00
1x Caesar Salad         $14.00
2x Sparkling Water      $10.00
Subtotal:               $60.00
Tax (8.5%):              $5.10
Tip:                    $12.00
TOTAL:                  $77.10
Paid with: Visa *4821`;

export function UploadPanel({
  workspaceId,
  baseCurrency,
  members,
  receipts,
  onRefresh,
  onOpenReview,
}: UploadPanelProps) {
  const [paidByMemberId, setPaidByMemberId] = useState<string>(members[0]?.id ?? '');
  const [rawText, setRawText] = useState('');
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFiles = (files: FileList | null) => {
    if (!files) return;
    const arr = Array.from(files);
    const oversized = arr.find((f) => f.size > 10 * 1024 * 1024);
    if (oversized) {
      setError(`"${oversized.name}" exceeds the 10 MB limit.`);
      return;
    }
    setError(null);
    setSelectedFiles((prev) => [...prev, ...arr]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedFiles.length === 0 && !rawText.trim()) {
      setError('Drop receipt files or paste receipt text first.');
      return;
    }
    setSubmitting(true);
    setError(null);
    setStatusMsg(null);
    try {
      const formData = new FormData();
      formData.append('workspaceId', workspaceId);
      if (paidByMemberId || members[0]?.id) {
        formData.append('paidByMemberId', paidByMemberId || members[0].id);
      }
      for (const file of selectedFiles) {
        formData.append('files', file);
      }
      if (rawText.trim()) {
        formData.append('rawText', rawText.trim());
      }

      const res = await fetch('/api/receipts/ingest', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Upload failed');
      }

      const flagged = data.results.filter((r: { flagsCount: number }) => r.flagsCount > 0).length;
      setStatusMsg(
        `Processed ${data.results.length} receipt(s). ${
          flagged > 0 ? `${flagged} flagged for review.` : 'All verified!'
        }`
      );
      setSelectedFiles([]);
      setRawText('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to process receipt');
    } finally {
      setSubmitting(false);
    }
  };

  const activeReceipts = receipts.filter((r) => r.status !== 'merged');

  return (
    <div className="space-y-6">
      <form
        onSubmit={handleSubmit}
        className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Add Receipts (Photos, PDFs, or Pasted Text)
            </h2>
            <p className="text-sm text-slate-500">
              Up to 10 MB per file. Receipt text is treated as untrusted data.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="payer-select" className="text-sm font-medium text-slate-700">
              Paid by:
            </label>
            <select
              id="payer-select"
              value={paidByMemberId || members[0]?.id || ''}
              onChange={(e) => setPaidByMemberId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            handleFiles(e.dataTransfer.files);
          }}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          aria-label="Drop receipt files or click to browse"
          className={`flex flex-col items-center justify-center rounded-lg border-2 border-dashed p-6 text-center cursor-pointer transition ${
            isDragging
              ? 'border-teal-600 bg-teal-50'
              : 'border-stone-300 hover:border-teal-500 hover:bg-stone-50'
          }`}
        >
          <Upload className="h-7 w-7 text-teal-700 mb-2" />
          <p className="text-sm font-medium text-stone-700">
            Drag &amp; drop PNG, JPG, PDF, or TXT files here, or click to browse
          </p>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,.pdf,.txt"
            className="hidden"
            onChange={(e) => handleFiles(e.target.files)}
          />
          {selectedFiles.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2 justify-center">
              {selectedFiles.map((f, idx) => (
                <span
                  key={`${f.name}-${idx}`}
                  className="inline-flex items-center gap-1 rounded-full bg-teal-100 px-3 py-1 text-xs font-medium text-teal-900"
                >
                  <FileText className="h-3.5 w-3.5" />
                  {f.name}
                </span>
              ))}
            </div>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label htmlFor="paste-receipt" className="text-sm font-medium text-stone-700">
              Or paste email / receipt text
            </label>
            <button
              type="button"
              onClick={() => setRawText(SAMPLE_TEXT)}
              className="text-xs font-medium text-teal-700 hover:text-teal-900"
            >
              Insert sample receipt
            </button>
          </div>
          <textarea
            id="paste-receipt"
            rows={4}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder="Paste receipt text, Uber email summary, or hotel invoice..."
            className="w-full rounded-lg border border-stone-300 p-3 text-sm font-mono focus:border-teal-600"
          />
        </div>

        {error && (
          <div role="alert" className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-sm text-rose-800">
            {error}
          </div>
        )}
        {statusMsg && (
          <div className="flex items-center justify-between rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-800">
            <span>{statusMsg}</span>
            <button
              type="button"
              onClick={onOpenReview}
              className="font-semibold underline hover:no-underline"
            >
              Open Review Queue
            </button>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            {submitting ? 'Extracting & Validating...' : 'Run Agent Pipeline'}
          </button>
        </div>
      </form>

      <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
          <h3 className="font-semibold text-slate-900">
            Workspace Receipts ({activeReceipts.length})
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-2.5 font-medium">Date</th>
                <th className="px-4 py-2.5 font-medium">Merchant</th>
                <th className="px-4 py-2.5 font-medium">Category</th>
                <th className="px-4 py-2.5 font-medium">Paid By</th>
                <th className="px-4 py-2.5 font-medium">Total</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {activeReceipts.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    No receipts yet. Upload a file or paste receipt text above.
                  </td>
                </tr>
              ) : (
                activeReceipts.map((r) => {
                  const payer =
                    members.find((m) => m.id === r.paidByMemberId)?.name ?? '—';
                  const openFlags = r.flags.filter((f) => !f.resolved).length;
                  return (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 whitespace-nowrap text-slate-600">
                        {r.date ?? '—'}
                      </td>
                      <td className="px-4 py-2.5 font-medium text-slate-900">
                        {r.merchant ?? <span className="italic text-rose-600">Unknown</span>}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">{r.category}</td>
                      <td className="px-4 py-2.5 text-slate-600">{payer}</td>
                      <td className="px-4 py-2.5 font-medium whitespace-nowrap">
                        {formatMoney(r.totalBaseMinor ?? r.totalMinor, baseCurrency)}
                        {r.currency && r.currency !== baseCurrency && (
                          <span className="ml-1.5 text-xs text-slate-400">
                            ({formatMoney(r.totalMinor, r.currency)})
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        {openFlags > 0 || r.status === 'needs_review' ? (
                          <button
                            type="button"
                            onClick={onOpenReview}
                            className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800 hover:bg-amber-200"
                          >
                            <AlertTriangle className="h-3 w-3" />
                            {openFlags} flag{openFlags === 1 ? '' : 's'}
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-800">
                            <CheckCircle2 className="h-3 w-3" />
                            Approved
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
