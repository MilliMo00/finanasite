import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router';
import { ChevronRight } from 'lucide-react';
import { NAV, type NavGroup } from '@/lib/navigation';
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

const OPEN_KEY = 'metra.nav.more';

function NavItems({ group, onNavigate }: { group: NavGroup; onNavigate?: () => void }) {
  return (
    <ul className="space-y-0.5">
      {group.items.filter((i) => !i.hidden).map((item) => (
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
  );
}

/** A collapsed group ("More"): opens on click, and by itself when one of its pages is open. */
function CollapsibleGroup({ group, onNavigate }: { group: NavGroup; onNavigate?: () => void }) {
  const { pathname } = useLocation();
  const inside = group.items.some((i) => pathname === i.path || pathname.startsWith(`${i.path}/`));
  const [open, setOpen] = useState(() => localStorage.getItem(OPEN_KEY) === '1');
  useEffect(() => { if (inside) setOpen(true); }, [inside]);
  const toggle = () => setOpen((o) => { localStorage.setItem(OPEN_KEY, o ? '0' : '1'); return !o; });
  return (
    <div>
      <button type="button" onClick={toggle} aria-expanded={open}
        className="mb-1.5 flex w-full items-center gap-1 rounded-md px-3 text-[11px] font-semibold uppercase tracking-wider text-ink-faint hover:text-ink-muted">
        <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} strokeWidth={2.2} />
        {group.label}
        {!open && <span className="ml-auto font-medium normal-case tracking-normal">{group.items.filter((i) => !i.hidden).length}</span>}
      </button>
      {open && <NavItems group={group} onNavigate={onNavigate} />}
    </div>
  );
}

export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav className="space-y-5" aria-label={t('Main')}>
      {NAV.map((group, i) => group.collapsible ? (
        <CollapsibleGroup key={group.label ?? i} group={group} onNavigate={onNavigate} />
      ) : (
        <div key={group.label ?? i}>
          {group.label && (
            <div className="mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-ink-faint">{group.label}</div>
          )}
          <NavItems group={group} onNavigate={onNavigate} />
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
