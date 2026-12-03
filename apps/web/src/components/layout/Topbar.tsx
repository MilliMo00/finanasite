import { useState } from 'react';
import { useNavigate } from 'react-router';
import { DropdownMenu as M, Dialog as D } from 'radix-ui';
import { ChevronDown, LogOut, Menu, Plus, Settings, X } from 'lucide-react';
import { Button } from '@/components/ui';
import { QUICK_ACTIONS } from '@/lib/navigation';
import { useLogout, useMe } from '@/features/auth/useAuth';
import { Brand, SidebarNav } from './Sidebar';
import { t } from '@/lib/i18n';
import { LanguageSwitch } from '@/components/LanguageSwitch';

const menuContent = 'z-50 min-w-52 rounded-xl border border-border bg-surface p-1 shadow-pop';
const menuItem =
  'flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] text-ink outline-none data-[highlighted]:bg-surface-muted';

export function Topbar() {
  const navigate = useNavigate();
  const { data: me } = useMe();
  const logout = useLogout();
  const [mobileOpen, setMobileOpen] = useState(false);
  const initials = me?.user.fullName.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();

  return (
    <header className="print:hidden sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-border bg-surface/85 px-4 backdrop-blur lg:px-8">
      {/* Mobile navigation drawer */}
      <D.Root open={mobileOpen} onOpenChange={setMobileOpen}>
        <D.Trigger asChild>
          <button className="rounded-md p-1.5 text-ink-muted hover:bg-surface-muted lg:hidden" aria-label={t('Open navigation')}>
            <Menu className="size-5" />
          </button>
        </D.Trigger>
        <D.Portal>
          <D.Overlay className="fixed inset-0 z-40 bg-ink/30 lg:hidden" />
          <D.Content className="fixed inset-y-0 left-0 z-50 flex w-72 flex-col bg-surface shadow-pop lg:hidden">
            <D.Title className="sr-only">{t('Navigation')}</D.Title>
            <D.Description className="sr-only">{t('Main navigation')}</D.Description>
            <div className="flex h-14 items-center justify-between border-b border-border px-3">
              <Brand />
              <D.Close className="rounded-md p-1.5 text-ink-muted hover:bg-surface-muted" aria-label={t('Close navigation')}>
                <X className="size-4" />
              </D.Close>
            </div>
            <div className="flex-1 overflow-y-auto px-3 py-4">
              <SidebarNav onNavigate={() => setMobileOpen(false)} />
            </div>
          </D.Content>
        </D.Portal>
      </D.Root>

      <div className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink-subtle">{me?.organization.name}</div>

      {me?.organization.role !== 'viewer' && (
        <M.Root>
          <M.Trigger asChild>
            <Button size="sm">
              <Plus className="size-4" /> {t('New')}
              <ChevronDown className="size-3.5 opacity-70" />
            </Button>
          </M.Trigger>
          <M.Portal>
            <M.Content align="end" sideOffset={6} className={menuContent}>
              <M.Label className="px-2.5 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-faint">{t('Quick actions')}</M.Label>
              {QUICK_ACTIONS.map((a) => (
                <M.Item key={a.path} className={menuItem} onSelect={() => navigate(a.path)}>
                  <a.icon className="size-4 text-ink-subtle" /> {a.label}
                </M.Item>
              ))}
            </M.Content>
          </M.Portal>
        </M.Root>
      )}

      <LanguageSwitch className="hidden sm:inline-flex" />

      <M.Root>
        <M.Trigger asChild>
          <button className="flex items-center gap-2 rounded-lg p-1 pr-2 hover:bg-surface-muted" aria-label={t('Account menu')}>
            <span className="flex size-7 items-center justify-center rounded-full bg-brand-100 text-[11px] font-semibold text-brand-700">
              {initials}
            </span>
            <ChevronDown className="hidden size-3.5 text-ink-faint sm:block" />
          </button>
        </M.Trigger>
        <M.Portal>
          <M.Content align="end" sideOffset={6} className={menuContent}>
            <div className="px-2.5 py-2">
              <div className="text-[13px] font-medium">{me?.user.fullName}</div>
              <div className="text-xs text-ink-subtle">{me?.user.email}</div>
            </div>
            <M.Separator className="my-1 h-px bg-border" />
            <div className="px-2.5 py-1.5 sm:hidden"><LanguageSwitch /></div>
            <M.Item className={menuItem} onSelect={() => navigate('/settings')}>
              <Settings className="size-4 text-ink-subtle" /> {t('Settings')}
            </M.Item>
            <M.Item
              className={menuItem}
              onSelect={() => logout.mutate(undefined, { onSuccess: () => navigate('/login', { replace: true }) })}
            >
              <LogOut className="size-4 text-ink-subtle" /> {t('Sign out')}
            </M.Item>
          </M.Content>
        </M.Portal>
      </M.Root>
    </header>
  );
}
