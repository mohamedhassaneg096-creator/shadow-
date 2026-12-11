import { Clapperboard, Cpu, SlidersHorizontal, Wrench } from 'lucide-react';

export type ActiveTab = 'tools' | 'brains' | 'settings' | 'studio';

interface SidebarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  isDesktop: boolean;
  workingCount: number | null;
  totalCount: number | null;
  connectedAgentsCount: number | null;
  studioProjectsCount: number | null;
}

export function Sidebar({
  activeTab,
  onSelectTab,
  isDesktop,
  workingCount,
  totalCount,
  connectedAgentsCount,
  studioProjectsCount,
}: SidebarProps) {
  return (
    <aside className="w-60 shrink-0 border-l border-slate-800/90 bg-[#0F1521] flex flex-col justify-between select-none">
      <div>
        {/* Brand Zone */}
        <div className="px-5 py-5 border-b border-slate-800/80 flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg overflow-hidden shrink-0 border border-slate-700/60 bg-[#0B0F17] flex items-center justify-center">
            <svg viewBox="0 0 512 512" className="w-full h-full" aria-hidden="true">
              <defs>
                <linearGradient id="sbAccent" x1="176" y1="136" x2="368" y2="376" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#60A5FA" />
                  <stop offset="100%" stopColor="#1D4ED8" />
                </linearGradient>
              </defs>
              <rect width="512" height="512" rx="108" fill="#111827" />
              <path
                d="M148 164C148 152.954 156.954 144 168 144H184C191.5 144 198.4 148.2 201.8 154.9L244 238C247.5 244.9 247.5 253.1 244 260L201.8 343.1C198.4 349.8 191.5 354 184 354H168C156.954 354 148 345.046 148 334V164Z"
                fill="#E2E8F0"
              />
              <path
                d="M236 164.5C236 151.95 249.85 144.33 260.45 151.05L378.2 225.7C388.05 231.94 388.05 246.31 378.2 252.55L260.45 327.2C249.85 333.92 236 326.3 236 313.75V164.5Z"
                transform="translate(0 17)"
                fill="url(#sbAccent)"
              />
            </svg>
          </div>
          <span
            dir="ltr"
            className="text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0"
          >
            VideoStudio
          </span>
        </div>

        {/* Navigation Links */}
        <nav className="p-3 space-y-1" aria-label="التنقل الرئيسي">
          <button
            type="button"
            onClick={() => onSelectTab('tools')}
            className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'tools'
                ? 'bg-blue-600/15 text-blue-400 border border-blue-500/30'
                : 'text-slate-300 hover:bg-slate-800/60 hover:text-slate-100 border border-transparent'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Wrench className="w-4 h-4 shrink-0" />
              <span>فحص الأدوات</span>
            </span>
            {isDesktop && workingCount !== null && totalCount !== null && (
              <span className="text-xs text-slate-400 tabular-nums">
                {workingCount}/{totalCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('brains')}
            className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'brains'
                ? 'bg-blue-600/15 text-blue-400 border border-blue-500/30'
                : 'text-slate-300 hover:bg-slate-800/60 hover:text-slate-100 border border-transparent'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Cpu className="w-4 h-4 shrink-0" />
              <span>العقول والربط (MCP)</span>
            </span>
            {isDesktop && connectedAgentsCount !== null && connectedAgentsCount > 0 && (
              <span className="text-xs text-emerald-400 tabular-nums">
                {connectedAgentsCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('settings')}
            className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'settings'
                ? 'bg-blue-600/15 text-blue-400 border border-blue-500/30'
                : 'text-slate-300 hover:bg-slate-800/60 hover:text-slate-100 border border-transparent'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <SlidersHorizontal className="w-4 h-4 shrink-0" />
              <span>إعدادات الأداء والنظام</span>
            </span>
          </button>

          {/* 4th Tab: Video Production Studio */}
          <button
            type="button"
            onClick={() => onSelectTab('studio')}
            className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'studio'
                ? 'bg-blue-600/15 text-blue-400 border border-blue-500/30'
                : 'text-slate-300 hover:bg-slate-800/60 hover:text-slate-100 border border-transparent'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Clapperboard className="w-4 h-4 shrink-0" />
              <span>إنتاج الفيديوهات</span>
            </span>
            {isDesktop && studioProjectsCount !== null && studioProjectsCount > 0 && (
              <span className="text-xs text-slate-400 tabular-nums">
                {studioProjectsCount}
              </span>
            )}
          </button>
        </nav>
      </div>

      {/* Quiet Stage Note */}
      <div className="px-5 py-4 border-t border-slate-800/80 text-xs text-slate-400 space-y-1">
        <div>استوديو الإنتاج والأسلوب</div>
        <div className="text-slate-500">
          {isDesktop ? 'وضع سطح المكتب المثبت' : 'معاينة المتصفح'}
        </div>
      </div>
    </aside>
  );
}
