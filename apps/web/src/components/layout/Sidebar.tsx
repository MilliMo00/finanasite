import { NavLink } from 'react-router';
import { NAV } from '@/lib/navigation';
import { cn } from '@/lib/cn';
import { t } from '@/lib/i18n';

export function Brand() {
  return (
    <div className="flex items-center gap-2.5 px-2">
      <img src="/favicon.svg" alt="" className="size-7" />
      <div className="leading-tight">
        <div className="text-[14px] font-semibold tracking-tight">{t('METRA')}</div>
        <div className="text-[11px] font-medium text-ink-subtle">{t('Business Hub')}</div>
      </div>
    </div>
  );
}

export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav className="space-y-5" aria-label={t('Main')}>
      {NAV.map((group, i) => (
        <div key={group.label ?? i}>
          {group.label && (
            <div className="mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-ink-faint">{group.label}</div>
          )}
          <ul className="space-y-0.5">
            {group.items.map((item) => (
              <li key={item.path}>
                <NavLink
                  to={item.path}
                  end={item.path === '/'}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    cn(
                      'flex items-center gap-2.5 rounded-lg px-3 py-1.5 text-[13.5px] font-medium transition-colors',
                      isActive ? 'bg-brand-50 text-brand-700' : 'text-ink-muted hover:bg-surface-muted hover:text-ink',
                    )
                  }
                >
                  <item.icon className="size-4 shrink-0" strokeWidth={1.9} />
                  <span className="truncate">{item.label}</span>
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function Sidebar() {
  return (
    <aside className="print:hidden fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-border bg-surface lg:flex">
      <div className="flex h-14 items-center border-b border-border px-3">
        <Brand />
      </div>
      <div className="flex-1 overflow-y-auto px-3 py-4">
        <SidebarNav />
      </div>
    </aside>
  );
}
