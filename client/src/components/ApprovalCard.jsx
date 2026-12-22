import React from 'react';
import { ShieldAlert, Check, X, Terminal, Rocket, Wrench, SearchCode } from 'lucide-react';

function getToolMeta(name = '') {
  if (name.startsWith('rea__')) {
    return { badge: 'REA', label: name.slice(5), color: 'bg-indigo-100 text-indigo-700', Icon: SearchCode };
  }
  if (name.startsWith('treg__')) {
    return { badge: 'TREG', label: name.slice(6), color: 'bg-amber-100 text-amber-800', Icon: Wrench };
  }
  if (name === 'cost_budget_guard') {
    return { badge: 'BUDGET', label: 'Cost budget cap reached', color: 'bg-red-100 text-red-700', Icon: ShieldAlert };
  }
  if (name === 'github_push' || name === 'firebase_deploy_isolated') {
    return { badge: 'DEPLOY', label: name, color: 'bg-emerald-100 text-emerald-800', Icon: Rocket };
  }
  return { badge: 'SHELL', label: name, color: 'bg-neutral-200 text-neutral-800', Icon: Terminal };
}

export default function ApprovalCard({ approval, onDecision }) {
  if (!approval) return null;
  const { badge, label, color, Icon } = getToolMeta(approval.name);

  return (
    <div className="my-2.5 rounded-2xl border border-amber-300 bg-amber-50/70 p-4 shadow-sm space-y-3 text-xs">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-amber-100 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-semibold text-neutral-900">Approval required (Ask mode)</span>
              <span className={`text-[9px] px-1.5 py-0.5 rounded font-semibold uppercase tracking-wide ${color}`}>
                {badge}
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-neutral-600 mt-0.5 font-mono">
              <Icon className="w-3 h-3 shrink-0" />
              <span className="truncate">{label}</span>
            </div>
          </div>
        </div>
      </div>

      <pre className="p-2.5 rounded-xl bg-white border border-amber-200/80 font-mono text-[11px] text-neutral-800 overflow-x-auto max-h-40 whitespace-pre-wrap break-words">
        {approval.args?.command
          ? approval.args.command
          : JSON.stringify(approval.args || {}, null, 2)}
      </pre>

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => onDecision(approval.id, false)}
          className="px-3 py-1.5 rounded-xl border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-700 font-medium inline-flex items-center gap-1.5 transition"
        >
          <X className="w-3.5 h-3.5" />
          Deny
        </button>
        <button
          type="button"
          onClick={() => onDecision(approval.id, true)}
          className="px-3.5 py-1.5 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white font-medium inline-flex items-center gap-1.5 transition"
        >
          <Check className="w-3.5 h-3.5" />
          Approve &amp; Run
        </button>
      </div>
    </div>
  );
}
