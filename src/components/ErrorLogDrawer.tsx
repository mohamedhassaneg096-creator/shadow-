import { useState } from 'react';
import { AlertTriangle, Bug, Check, Copy, Trash2, X } from 'lucide-react';
import type { ErrorLogEntry } from '../../electron/errorClassifier';

interface ErrorLogDrawerProps {
  entries: ErrorLogEntry[];
  onClear: () => void;
}

function formatSingleEntry(entry: ErrorLogEntry): string {
  return [
    `[${entry.code}] ${entry.description}`,
    `القسم: ${entry.section}`,
    `الوقت: ${new Date(entry.timestamp).toLocaleString('ar-EG')}`,
    `الخطأ الأصلي:`,
    entry.rawError,
  ].join('\n');
}

export function ErrorLogDrawer({ entries, onClear }: ErrorLogDrawerProps) {
  const [open, setOpen] = useState(false);
  const [copiedAll, setCopiedAll] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopyAll = () => {
    const text = entries.map(formatSingleEntry).join('\n\n====================\n\n');
    void navigator.clipboard?.writeText(text);
    setCopiedAll(true);
    window.setTimeout(() => setCopiedAll(false), 1800);
  };

  const handleCopyOne = (entry: ErrorLogEntry) => {
    void navigator.clipboard?.writeText(formatSingleEntry(entry));
    setCopiedId(entry.id);
    window.setTimeout(() => setCopiedId(null), 1800);
  };

  return (
    <>
      {/* Small floating toggle button on side of screen across all pages */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="سجل المشاكل"
        title="سجل المشاكل"
        className={`fixed left-4 bottom-5 z-40 inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium shadow-lg transition-colors cursor-pointer whitespace-nowrap ${
          entries.length > 0
            ? 'border-red-500/60 bg-red-950/90 text-red-200 hover:bg-red-900/90'
            : 'border-slate-700/90 bg-[#111827]/95 text-slate-300 hover:bg-slate-800'
        }`}
      >
        <Bug className="w-4 h-4 shrink-0" />
        <span>سجل المشاكل</span>
        {entries.length > 0 && (
          <span className="min-w-[1.25rem] h-5 px-1 rounded bg-red-600 text-white text-[11px] font-mono inline-flex items-center justify-center tabular-nums">
            {entries.length}
          </span>
        )}
      </button>

      {/* Backdrop */}
      {open && (
        <div
          className="fixed inset-0 z-40 bg-black/45"
          onClick={() => setOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Side Drawer */}
      <aside
        aria-label="سجل المشاكل"
        className={`fixed top-0 left-0 z-50 h-full w-full max-w-md border-r border-slate-800 bg-[#0F1521] shadow-2xl flex flex-col transition-transform duration-200 ${
          open ? 'translate-x-0' : '-translate-x-full pointer-events-none'
        }`}
      >
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
            <h2 className="text-base font-semibold text-slate-100">سجل المشاكل</h2>
            <span className="text-xs text-slate-400 tabular-nums">({entries.length})</span>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
            title="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Actions */}
        <div className="px-5 py-3 border-b border-slate-800/80 flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={entries.length === 0}
            onClick={handleCopyAll}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-700 bg-[#111827] text-slate-200 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
          >
            {copiedAll ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>تم النسخ</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 shrink-0" />
                <span>نسخ كل المشاكل</span>
              </>
            )}
          </button>

          <button
            type="button"
            disabled={entries.length === 0}
            onClick={onClear}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-red-500/40 bg-red-950/20 text-red-300 hover:bg-red-950/40 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5 shrink-0" />
            <span>مسح السجل</span>
          </button>
        </div>

        {/* Entries List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {entries.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-500">
              لا توجد مشاكل مسجلة حالياً. أي خطأ يحدث في التطبيق سيظهر هنا فوراً.
            </div>
          ) : (
            entries.map((entry) => {
              const isCopied = copiedId === entry.id;
              return (
                <div
                  key={entry.id}
                  className="rounded-lg border border-slate-800 bg-[#111827] p-3.5 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1 min-w-0">
                      <div dir="ltr" className="font-mono text-xs font-semibold text-red-400 break-all">
                        {entry.code}
                      </div>
                      <div className="text-xs text-slate-200 leading-relaxed">
                        {entry.description}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleCopyOne(entry)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-700 bg-[#0B0F17] text-[11px] text-slate-300 hover:bg-slate-800 cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      {isCopied ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                          <span>تم</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3 shrink-0" />
                          <span>نسخ مشكلة واحدة</span>
                        </>
                      )}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 tabular-nums">
                    <span>الجزء: {entry.section}</span>
                    <span aria-hidden="true">·</span>
                    <span>{new Date(entry.timestamp).toLocaleString('ar-EG')}</span>
                  </div>

                  <div className="space-y-1">
                    <div className="text-[11px] text-slate-500">نص الخطأ الأصلي الكامل:</div>
                    <pre
                      dir="ltr"
                      className="rounded bg-[#080B12] border border-slate-800/80 p-2.5 text-[11px] font-mono text-red-200 whitespace-pre-wrap break-all select-text"
                    >
                      {entry.rawError}
                    </pre>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>
    </>
  );
}
