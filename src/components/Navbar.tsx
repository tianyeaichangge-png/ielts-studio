import React from 'react';
import { BookOpen, Notebook, PenLine, Settings, type LucideIcon } from 'lucide-react';
import { ActiveTab } from '../types/ielts';

interface NavbarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onOpenApiKeyModal: () => void;
  hasApiKey: boolean;
}

const tabs: { id: ActiveTab; label: string; icon: LucideIcon }[] = [
  { id: 'vocabulary', label: '单词', icon: BookOpen },
  { id: 'writing', label: '写作', icon: PenLine },
  { id: 'notes', label: '笔记', icon: Notebook },
];

const sidebarIconProps = {
  size: 18,
  strokeWidth: 1.5,
  absoluteStrokeWidth: true,
  'aria-hidden': true,
} as const;

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  onSelectTab,
  onOpenApiKeyModal,
  hasApiKey,
}) => (
  <>
    <header className="app-header select-none">
      <div className="app-brand">
        <span className="size-1.5 shrink-0 rounded-full bg-braun-orange" aria-hidden="true" />
        <span className="text-[13px] font-semibold leading-4 tracking-tight">叶子的雅思小站</span>
        <span className="app-brand-mark font-mono text-[9px] leading-4 tracking-[0.16em]">IELTS STUDIO</span>
      </div>
    </header>

    <div className="app-sidebar select-none">
      <nav aria-label="主导航">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => onSelectTab(id)}
            aria-current={activeTab === id ? 'page' : undefined}
            aria-label={label}
            className="app-nav-item"
          >
            <Icon {...sidebarIconProps} className="app-nav-icon" />
            <span className="app-nav-label" aria-hidden="true">{label}</span>
          </button>
        ))}
      </nav>

      <button
        type="button"
        onClick={onOpenApiKeyModal}
        aria-label="DeepSeek API Key 设置"
        aria-description={hasApiKey ? undefined : '尚未配置 DeepSeek API Key'}
        className="app-nav-settings"
      >
        <span className="relative">
          <Settings {...sidebarIconProps} />
          {!hasApiKey && (
            <span
              aria-hidden="true"
              className="absolute -right-1 -top-1 size-1.5 rounded-full bg-[var(--sidebar-accent)]"
            />
          )}
        </span>
      </button>
    </div>
  </>
);
