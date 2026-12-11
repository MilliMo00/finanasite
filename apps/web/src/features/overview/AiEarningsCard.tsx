import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
import { Alert, Card, CardHeader, Skeleton, Table, TBody, Td, Th, THead, Tr, type PeriodValue } from '@/components/ui';
import { api } from '@/lib/api';
import { qs } from '@/features/finance/api';
import { formatMoney } from '@/lib/format';
import { cn } from '@/lib/cn';
import { intlLocale, t } from '@/lib/i18n';

interface AiNumbers { revenue: string; cost: string; net: string; markup: string | null; costMissing: boolean }
export interface AiEconomics extends AiNumbers {
  period: { from: string; to: string };
  previous: AiNumbers;
  parts: { crm: AiNumbers; posts: AiNumbers };
  providers: Array<{ provider: string; cost: string }>;
  months: Array<AiNumbers & { month: string; partial: boolean }>;
}

export const useAiEconomics = (period: PeriodValue) => useQuery({
  queryKey: ['overview-ai', period],
  queryFn: () => api.get<AiEconomics>(`/overview/ai${qs({ preset: period.preset, from: period.from, to: period.to })}`),
  enabled: period.preset !== 'custom' || (!!period.from && !!period.to),
  placeholderData: keepPreviousData,
});

const signed = (v: string) => { const n = Number(v); return n > 0 ? `+${formatMoney(n)}` : formatMoney(n); };
const tone = (v: string) => (Number(v) < 0 ? 'text-negative' : Number(v) > 0 ? 'text-positive' : '');
const monthName = (m: string) => {
  const s = new Date(`${m}-01T00:00:00`).toLocaleDateString(intlLocale, { month: 'short', year: '2-digit' }).replace(/\s*г\.?$/, '');
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const pct = (cur: string, prev: string) => { const p = Number(prev), c = Number(cur); return p ? ((c - p) / Math.abs(p)) * 100 : null; };

function Big({ label, value, hint, className }: { label: string; value: string; hint?: string; className?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[12.5px] text-ink-subtle">{label}</div>
      <div className={cn('text-[24px] font-semibold leading-tight tracking-tight tabular', className)}>{value}</div>
      {hint && <div className="mt-0.5 text-[12px] text-ink-faint">{hint}</div>}
    </div>
  );
}

/** Earnings on AI: what customers paid for AI features against what the AI providers charged for it. */
export function AiEarningsCard({ period }: { period: PeriodValue }) {
  const q = useAiEconomics(period);
  const a = q.data;
  if (q.isError) return null;
  const change = a ? pct(a.net, a.previous.net) : null;
  const parts = a ? ([
    { key: 'crm', label: t('AI in CRM funnels'), hint: t('OpenRouter'), n: a.parts.crm },
    { key: 'posts', label: t('AI posts and images'), hint: t('xAI · Gemini · Perplexity'), n: a.parts.posts },
  ] as const) : [];
  return (
    <Card className="mt-6 min-w-0">
      <CardHeader
        title={<span className="flex items-center gap-2"><Sparkles className="size-4 text-brand-600" />{t('Earnings on AI')}</span>}
        tip={t('What customers paid for AI features (CRM AI and AI posts, from their METRA balance) minus what the AI providers charged for that work (METRA usage log: OpenRouter, xAI, Gemini, Perplexity). Follows the period filter.')}
        description={t('Customers paid for AI − what AI cost us = what we keep')} />
      {!a ? <div className="p-5"><Skeleton className="h-28" /></div> : (
        <div className={cn('grid gap-0 xl:grid-cols-[1.25fr_1fr]', q.isFetching && 'opacity-70')}>
          <div className="min-w-0 border-b border-border p-5 xl:border-b-0 xl:border-r">
            <div className="grid grid-cols-2 gap-5 sm:grid-cols-4">
              <Big label={t('Customers paid for AI')} value={formatMoney(a.revenue)} />
              <Big label={t('AI cost us')} value={formatMoney(a.cost)} hint={a.providers[0] ? `${a.providers[0].provider}: ${formatMoney(a.providers[0].cost)}` : undefined} />
              <Big label={t('Net on AI')} value={signed(a.net)} className={tone(a.net)}
                hint={change !== null ? t('{0} vs previous period', { 0: `${change >= 0 ? '+' : ''}${change.toFixed(0)}%` }) : undefined} />
              <Big label={t('Markup')} value={a.markup ? `×${Number(a.markup).toFixed(2)}` : '—'}
                hint={a.markup ? t('$1 of AI brings {0}', { 0: formatMoney(a.markup) }) : undefined} />
            </div>

            <Table className="mt-5">
              <THead><Tr><Th>{t('What')}</Th><Th numeric>{t('Paid by customers')}</Th><Th numeric>{t('AI cost')}</Th><Th numeric>{t('Kept')}</Th><Th numeric>{t('Markup')}</Th></Tr></THead>
              <TBody>
                {parts.map((p) => (
                  <Tr key={p.key}>
                    <Td><div className="font-medium">{p.label}</div><div className="text-[11.5px] text-ink-faint">{p.hint}</div></Td>
                    <Td numeric>{formatMoney(p.n.revenue)}</Td>
                    <Td numeric>{formatMoney(p.n.cost)}</Td>
                    <Td numeric className={cn('font-medium', tone(p.n.net))}>{signed(p.n.net)}</Td>
                    <Td numeric>{p.n.markup ? `×${Number(p.n.markup).toFixed(1)}` : '—'}</Td>
                  </Tr>
                ))}
              </TBody>
            </Table>

            {a.providers.length > 1 && (
              <p className="mt-3 text-[12px] text-ink-subtle">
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
              <THead><Tr><Th>{t('Month')}</Th><Th numeric>{t('Got paid')}</Th><Th numeric>{t('AI cost')}</Th><Th numeric>{t('Kept')}</Th></Tr></THead>
              <TBody>
                {a.months.map((m) => (
                  <Tr key={m.month}>
                    <Td>{monthName(m.month)}{m.partial && <span className="ml-1 text-[11px] text-ink-faint">({t('so far')})</span>}</Td>
                    <Td numeric>{Number(m.revenue) ? formatMoney(m.revenue) : '—'}</Td>
                    <Td numeric>{Number(m.cost) ? formatMoney(m.cost) : '—'}</Td>
                    <Td numeric className={cn('font-medium', tone(m.net))}>{Number(m.net) ? signed(m.net) : '—'}</Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
            <p className="mt-3 text-[11.5px] leading-snug text-ink-subtle">
              {t('Counted by tokens actually used, not by top-ups. Topping OpenRouter up by $100 is prepayment: the cost is what the tokens used up. Example: tokens for $100 that customers paid $150 for = $50 net on AI.')}
            </p>
          </div>
        </div>
      )}
    </Card>
  );
}
