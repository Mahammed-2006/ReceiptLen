'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Receipt as ReceiptIcon,
  AlertTriangle,
  PieChart,
  MessageSquare,
  Plus,
  Users,
  ShieldCheck,
} from 'lucide-react';
import { Workspace, Member, Receipt, FxRate } from '@/components/types';
import { UploadPanel } from '@/components/UploadPanel';
import { ReviewQueue } from '@/components/ReviewQueue';
import { ReportAndSplit } from '@/components/ReportAndSplit';
import { ChatPanel } from '@/components/ChatPanel';

type TabKey = 'upload' | 'review' | 'report' | 'chat';

export default function HomePage() {
  const [workspaces, setWorkspaces] = useState<(Workspace & { members: Member[] })[]>([]);
  const [activeWsId, setActiveWsId] = useState<string>('');
  const [wsDetail, setWsDetail] = useState<{
    workspace: Workspace;
    members: Member[];
    receipts: Receipt[];
    fxRates: FxRate[];
  } | null>(null);
  const [tab, setTab] = useState<TabKey>('upload');
  const [showNewWs, setShowNewWs] = useState(false);
  const [newWsName, setNewWsName] = useState('');
  const [newWsCurrency, setNewWsCurrency] = useState('USD');
  const [newWsMembers, setNewWsMembers] = useState('Asha, Ravi, Maya');
  const [newMemberName, setNewMemberName] = useState('');

  const loadWorkspaces = useCallback(async () => {
    const res = await fetch('/api/workspaces');
    if (res.ok) {
      const data = await res.json();
      setWorkspaces(data.workspaces);
      if (data.workspaces.length > 0 && !activeWsId) {
        setActiveWsId(data.workspaces[0].id);
      } else if (data.workspaces.length === 0) {
        setShowNewWs(true);
      }
    }
  }, [activeWsId]);

  const loadWorkspaceDetail = useCallback(async () => {
    if (!activeWsId) return;
    const res = await fetch(`/api/workspaces/${activeWsId}`);
    if (res.ok) {
      const data = await res.json();
      setWsDetail(data);
    }
  }, [activeWsId]);

  useEffect(() => {
    loadWorkspaces();
  }, [loadWorkspaces]);

  useEffect(() => {
    loadWorkspaceDetail();
  }, [loadWorkspaceDetail]);

  const createWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    const memberList = newWsMembers
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((name) => ({ name }));
    if (!newWsName.trim() || memberList.length === 0) return;

    const res = await fetch('/api/workspaces', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: newWsName.trim(),
        baseCurrency: newWsCurrency.toUpperCase(),
        retainImages: true,
        members: memberList,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      setNewWsName('');
      setShowNewWs(false);
      await loadWorkspaces();
      setActiveWsId(data.workspace.id);
    }
  };

  const addMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWsId || !newMemberName.trim()) return;
    await fetch(`/api/workspaces/${activeWsId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'add_member', name: newMemberName.trim() }),
    });
    setNewMemberName('');
    await loadWorkspaceDetail();
  };

  const toggleRetainImages = async () => {
    if (!wsDetail) return;
    await fetch(`/api/workspaces/${wsDetail.workspace.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ retainImages: !wsDetail.workspace.retainImages }),
    });
    await loadWorkspaceDetail();
  };

  const flaggedCount =
    wsDetail?.receipts.filter(
      (r) =>
        r.status !== 'merged' &&
        (r.status === 'needs_review' || r.flags.some((f) => !f.resolved))
    ).length ?? 0;

  return (
    <div className="min-h-screen flex flex-col">
      <header className="border-b border-stone-200 bg-white/95 backdrop-blur">
        <div className="mx-auto max-w-6xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-lg bg-teal-700 text-white flex items-center justify-center font-bold shadow-sm">
              RL
            </div>
            <div>
              <h1 className="text-lg font-bold text-stone-900 leading-tight">
                ReceiptLens
              </h1>
              <p className="text-xs text-stone-500">
                AI Receipt Extraction &amp; Settlement Agent
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {workspaces.length > 0 && (
              <select
                aria-label="Select workspace"
                value={activeWsId}
                onChange={(e) => setActiveWsId(e.target.value)}
                className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-sm font-medium text-stone-800"
              >
                {workspaces.map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    {ws.name} ({ws.baseCurrency})
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => setShowNewWs((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-sm font-medium text-stone-700 hover:bg-stone-50"
            >
              <Plus className="h-4 w-4" />
              New Group
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 space-y-6">
        {showNewWs && (
          <form
            onSubmit={createWorkspace}
            className="rounded-xl border border-teal-200 bg-teal-50/70 p-5 space-y-3"
          >
            <h2 className="font-semibold text-stone-900">Create Expense Group</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                required
                placeholder="Group name (e.g. Tahoe Trip)"
                value={newWsName}
                onChange={(e) => setNewWsName(e.target.value)}
                className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
              />
              <input
                type="text"
                maxLength={3}
                required
                placeholder="Base currency (USD)"
                value={newWsCurrency}
                onChange={(e) => setNewWsCurrency(e.target.value)}
                className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm uppercase"
              />
              <input
                type="text"
                required
                placeholder="Members (comma-separated)"
                value={newWsMembers}
                onChange={(e) => setNewWsMembers(e.target.value)}
                className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewWs(false)}
                className="rounded-lg px-3 py-1.5 text-sm text-stone-600 hover:bg-stone-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-teal-700 px-4 py-1.5 text-sm font-semibold text-white hover:bg-teal-800"
              >
                Create Group
              </button>
            </div>
          </form>
        )}

        {wsDetail && (
          <>
            {/* Members & Retention Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-200 bg-white px-4 py-3 text-sm shadow-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Users className="h-4 w-4 text-teal-700" />
                <span className="font-medium text-stone-700">Members:</span>
                {wsDetail.members.map((m) => (
                  <span
                    key={m.id}
                    className="rounded-full bg-stone-100 px-2.5 py-0.5 text-xs font-medium text-stone-800"
                  >
                    {m.name}
                  </span>
                ))}
                <form onSubmit={addMember} className="inline-flex items-center gap-1 ml-1">
                  <input
                    type="text"
                    placeholder="Add member..."
                    value={newMemberName}
                    onChange={(e) => setNewMemberName(e.target.value)}
                    className="w-28 rounded border border-stone-300 px-2 py-0.5 text-xs"
                  />
                  <button
                    type="submit"
                    className="rounded bg-stone-800 px-2 py-0.5 text-xs font-medium text-white hover:bg-stone-700"
                  >
                    Add
                  </button>
                </form>
              </div>
              <label className="inline-flex items-center gap-1.5 text-xs text-stone-600 cursor-pointer">
                <ShieldCheck className="h-4 w-4 text-teal-700" />
                <input
                  type="checkbox"
                  checked={wsDetail.workspace.retainImages}
                  onChange={toggleRetainImages}
                  className="rounded border-stone-300 accent-teal-700"
                />
                Retain uploaded images
              </label>
            </div>

            {/* Navigation Tabs */}
            <nav aria-label="Workspace sections" className="flex flex-wrap gap-2 border-b border-stone-200 pb-2">
              <button
                type="button"
                onClick={() => setTab('upload')}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition ${
                  tab === 'upload'
                    ? 'bg-teal-700 text-white shadow-sm'
                    : 'bg-white text-stone-700 hover:bg-stone-100 border border-stone-200'
                }`}
              >
                <ReceiptIcon className="h-4 w-4" />
                Upload &amp; Receipts
              </button>
              <button
                type="button"
                onClick={() => setTab('review')}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition ${
                  tab === 'review'
                    ? 'bg-teal-700 text-white shadow-sm'
                    : 'bg-white text-stone-700 hover:bg-stone-100 border border-stone-200'
                }`}
              >
                <AlertTriangle className="h-4 w-4" />
                Review Queue
                {flaggedCount > 0 && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                      tab === 'review'
                        ? 'bg-white text-teal-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {flaggedCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setTab('report')}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition ${
                  tab === 'report'
                    ? 'bg-teal-700 text-white shadow-sm'
                    : 'bg-white text-stone-700 hover:bg-stone-100 border border-stone-200'
                }`}
              >
                <PieChart className="h-4 w-4" />
                Split &amp; Report
              </button>
              <button
                type="button"
                onClick={() => setTab('chat')}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition ${
                  tab === 'chat'
                    ? 'bg-teal-700 text-white shadow-sm'
                    : 'bg-white text-stone-700 hover:bg-stone-100 border border-stone-200'
                }`}
              >
                <MessageSquare className="h-4 w-4" />
                Agent Chat
              </button>
            </nav>

            {tab === 'upload' && (
              <UploadPanel
                workspaceId={wsDetail.workspace.id}
                baseCurrency={wsDetail.workspace.baseCurrency}
                members={wsDetail.members}
                receipts={wsDetail.receipts}
                onRefresh={loadWorkspaceDetail}
                onOpenReview={() => setTab('review')}
              />
            )}

            {tab === 'review' && (
              <ReviewQueue
                receipts={wsDetail.receipts}
                members={wsDetail.members}
                onRefresh={loadWorkspaceDetail}
              />
            )}

            {tab === 'report' && (
              <ReportAndSplit
                workspaceId={wsDetail.workspace.id}
                baseCurrency={wsDetail.workspace.baseCurrency}
                members={wsDetail.members}
                receipts={wsDetail.receipts}
                fxRates={wsDetail.fxRates}
                onRefresh={loadWorkspaceDetail}
              />
            )}

            {tab === 'chat' && (
              <ChatPanel
                workspaceId={wsDetail.workspace.id}
                onRefresh={loadWorkspaceDetail}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}
