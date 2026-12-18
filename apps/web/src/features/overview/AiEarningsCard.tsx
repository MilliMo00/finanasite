import type { ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
import { Alert, Card, CardHeader, Skeleton, Table, TBody, Td, Th, THead, Tr, type PeriodValue } from '@/components/ui';
import { api } from '@/lib/api';
import { qs } from '@/features/finance/api';
import { formatMoney } from '@/lib/format';
import { cn } from '@/lib/cn';
import { intlLocale, plural, t } from '@/lib/i18n';

interface AiNumbers { revenue: string; cost: string; net: string; markup: string | null; costMissing: boolean }
type RentPart = 'crmNumbers' | 'bots' | 'channels' | 'traffic';
interface Totals extends AiNumbers {
  parts: { crm: AiNumbers; posts: AiNumbers };
  rent: { revenue: string; charges: number; parts: Record<RentPart, { revenue: string; charges: number }> };
  boosts: { revenue: string; charges: number };
  product: string;
}
export interface AiEconomics extends Totals {
  period: { from: string; to: string };
  previous: Totals;
  providers: Array<{ provider: string; cost: string }>;
  months: Array<Totals & { month: string; partial: boolean }>;
}

export const useAiEconomics = (period: PeriodValue) => useQuery({
  queryKey: ['overview-ai', period],
  queryFn: () => api.get<AiEconomics>(`/overview/ai${qs({ preset: period.preset, from: period.from, to: period.to })}`),
  enabled: period.preset !== 'custom' || (!!period.from && !!period.to),
  placeholderData: keepPreviousData,
});

const signed = (v: string) => { const n = Number(v); return n > 0 ? `+${formatMoney(n)}` : formatMoney(n); };
const tone = (v: string) => (Number(v) < 0 ? 'text-negative' : Number(v) > 0 ? 'text-positive' : '');
const dash = (v: string, f: (v: string) => string = formatMoney) => (Number(v) ? f(v) : '—');
const monthName = (m: string) => {
  const s = new Date(`${m}-01T00:00:00`).toLocaleDateString(intlLocale, { month: 'short', year: '2-digit' }).replace(/\s*г\.?$/, '');
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const pct = (cur: string, prev: string) => { const p = Number(prev), c = Number(cur); return p ? ((c - p) / Math.abs(p)) * 100 : null; };
const charges = (n: number) => `${n} ${plural(n, { one: t('charge'), few: t('charges (few)'), many: t('charges') })}`;

function Big({ label, value, hint, className }: { label: string; value: string; hint?: ReactNode; className?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[12.5px] text-ink-subtle">{label}</div>
      <div className={cn('text-[24px] font-semibold leading-tight tracking-tight tabular', className)}>{value}</div>
      {hint && <div className="mt-0.5 text-[12px] text-ink-faint">{hint}</div>}
    </div>
  );
}

function Group({ children }: { children: ReactNode }) {
  return <Tr><Td colSpan={5} className="bg-surface-muted py-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-faint">{children}</Td></Tr>;
}

/** What the product earns: net on AI (paid for AI − AI cost) + platform rent (CRM numbers, bots, channels). */
export function AiEarningsCard({ period }: { period: PeriodValue }) {
  const q = useAiEconomics(period);
  const a = q.data;
  if (q.isError) return null;
  const change = a ? pct(a.product, a.previous.product) : null;
  const ai = a ? ([
    { key: 'crm', label: t('AI in CRM funnels'), hint: 'OpenRouter', n: a.parts.crm },
    { key: 'posts', label: t('AI posts and images'), hint: 'xAI · Gemini · Perplexity', n: a.parts.posts },
  ] as const) : [];
  const rent = a ? ([
    { key: 'crmNumbers', label: t('CRM number (DMs)'), price: t('$45 / month') },
    { key: 'bots', label: t('Bots'), price: t('$25 / month') },
    { key: 'channels', label: t('Channels'), price: t('$10 / month') },
    { key: 'traffic', label: t('Traffic (leads)'), price: t('per lead, since 13 Dec') },
  ] as const) : [];
  return (
    <Card className="mt-6 min-w-0">
      <CardHeader
        title={<span className="flex items-center gap-2"><Sparkles className="size-4 text-brand-600" />{t('What the product earns')}</span>}
        tip={t('Two sources. AI: what customers paid for AI features (CRM AI and AI posts) minus what the AI providers charged for that work (METRA usage log). Platform rent: monthly charges for a CRM number, a bot or a channel; there is no direct cost behind them, so all of it is ours. Servers and salaries are not subtracted here: they are in net profit. Follows the period filter.')}
        description={t('Net on AI + platform rent = earned on the product')} />
      {!a ? <div className="p-5"><Skeleton className="h-28" /></div> : (
        <div className={cn('grid gap-0 xl:grid-cols-[1.35fr_1fr]', q.isFetching && 'opacity-70')}>
          <div className="min-w-0 border-b border-border p-5 xl:border-b-0 xl:border-r">
            <div className="grid grid-cols-2 gap-5 sm:grid-cols-4">
              <Big label={t('Net on AI')} value={signed(a.net)} className={tone(a.net)}
                hint={a.markup ? t('paid {0} · cost {1} · ×{2}', { 0: formatMoney(a.revenue), 1: formatMoney(a.cost), 2: Number(a.markup).toFixed(2) }) : undefined} />
              <Big label={t('Platform rent')} value={signed(a.rent.revenue)} className={tone(a.rent.revenue)}
                hint={a.rent.charges ? t('{0}: DMs, bots, channels, leads', { 0: charges(a.rent.charges) }) : undefined} />
              <Big label={t('Earned on the product')} value={signed(a.product)} className={tone(a.product)}
                hint={change !== null ? t('{0} vs previous period', { 0: `${change >= 0 ? '+' : ''}${change.toFixed(0)}%` }) : undefined} />
              <Big label={t('AI markup')} value={a.markup ? `×${Number(a.markup).toFixed(2)}` : '—'}
                hint={a.markup ? t('$1 of AI brings {0}', { 0: formatMoney(a.markup) }) : undefined} />
            </div>

            <Table className="mt-5">
              <THead><Tr><Th>{t('What')}</Th><Th numeric>{t('Paid by customers')}</Th><Th numeric>{t('Our cost')}</Th><Th numeric>{t('Kept')}</Th><Th numeric>{t('Markup / charges')}</Th></Tr></THead>
              <TBody>
                <Group>{t('AI')}</Group>
                {ai.map((p) => (
                  <Tr key={p.key}>
                    <Td><div className="font-medium">{p.label}</div><div className="text-[11.5px] text-ink-faint">{p.hint}</div></Td>
                    <Td numeric>{formatMoney(p.n.revenue)}</Td>
                    <Td numeric>{formatMoney(p.n.cost)}</Td>
                    <Td numeric className={cn('font-medium', tone(p.n.net))}>{signed(p.n.net)}</Td>
                    <Td numeric>{p.n.markup ? `×${Number(p.n.markup).toFixed(1)}` : '—'}</Td>
                  </Tr>
                ))}
                <Group>{t('Platform rent')}</Group>
                {rent.map((p) => {
                  const r = a.rent.parts[p.key];
                  return (
                    <Tr key={p.key}>
                      <Td><div className="font-medium">{p.label}</div><div className="text-[11.5px] text-ink-faint">{p.price}</div></Td>
                      <Td numeric>{dash(r.revenue)}</Td>
                      <Td numeric className="text-ink-faint">—</Td>
                      <Td numeric className={cn('font-medium', tone(r.revenue))}>{dash(r.revenue, signed)}</Td>
                      <Td numeric>{r.charges ? charges(r.charges) : '—'}</Td>
                    </Tr>
                  );
                })}
                <Tr className="font-semibold">
                  <Td>{t('Earned on the product')}</Td>
                  <Td numeric>{formatMoney(Number(a.revenue) + Number(a.rent.revenue))}</Td>
                  <Td numeric>{formatMoney(a.cost)}</Td>
                  <Td numeric className={tone(a.product)}>{signed(a.product)}</Td>
                  <Td numeric />
                </Tr>
              </TBody>
            </Table>

            {Number(a.boosts.revenue) > 0 && (
              <p className="mt-3 text-[12px] text-ink-subtle">
                {t('Boosts and reactions: customers paid {0} ({1}). Not added above: what Nakrutochka charged us is not in METRA’s export.', { 0: formatMoney(a.boosts.revenue), 1: charges(a.boosts.charges) })}
              </p>
            )}
            {a.providers.length > 0 && (
              <p className="mt-2 text-[12px] text-ink-subtle">
                {t('AI cost by provider')}: {a.providers.map((p) => `${p.provider} ${formatMoney(p.cost)}`).join(' · ')}
              </p>
            )}
            {(a.parts.crm.costMissing || a.parts.posts.costMissing) && (
              <div className="mt-3"><Alert tone="warning">{t('For part of this period METRA sent what customers paid for AI but not what it cost (there is no cost data for those days), so the net on AI is overstated there.')}</Alert></div>
            )}
          </div>

          <div className="min-w-0 p-5">
            <div className="mb-2 text-[13px] font-medium text-ink-muted">{t('By month')}</div>
            <Table>
              <THead><Tr><Th>{t('Month')}</Th><Th numeric>{t('Net on AI')}</Th><Th numeric>{t('Rent')}</Th><Th numeric>{t('Total')}</Th></Tr></THead>
              <TBody>
                {a.months.map((m) => (
                  <Tr key={m.month}>
                    <Td>{monthName(m.month)}{m.partial && <span className="ml-1 text-[11px] text-ink-faint">({t('so far')})</span>}</Td>
                    <Td numeric className={tone(m.net)}>{dash(m.net, signed)}</Td>
                    <Td numeric>{dash(m.rent.revenue, signed)}</Td>
                    <Td numeric className={cn('font-medium', tone(m.product))}>{dash(m.product, signed)}</Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
            <p className="mt-3 text-[11.5px] leading-snug text-ink-subtle">
              {t('AI is counted by tokens actually used, not by top-ups: topping OpenRouter up by $100 is prepayment. Example: tokens for $100 that customers paid $150 for = $50 net on AI. Rent has no direct cost, so it is all ours; servers and salaries are subtracted in net profit.')}
            </p>
          </div>
        </div>
      )}
    </Card>
  );
}
