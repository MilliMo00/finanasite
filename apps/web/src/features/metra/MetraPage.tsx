import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Card, KpiCard, PageHeader, PageLoader, PeriodFilter, periodRange, Table, TabPanel, Tabs, TBody, Td, Th, THead, Tr, type PeriodValue } from '@/components/ui';
import { MetraAnalytics } from './MetraAnalytics';
import { MetraUsersView } from './MetraUsers';
import { api } from '@/lib/api';
import { formatDateTime, formatMoney } from '@/lib/format';
import { t } from '@/lib/i18n';

interface MetraData {
  from: string;
  to: string;
  topups: { count: number; amountUsd: string; customers: number; items: Array<{ id: string; email: string | null; amountUsd: string; occurredAt: string; invoiceId: string | null; orderId: string | null }> };
  spendByKind: Array<{ kind: string; amountUsd: string; transactions: number }>;
  spendDaily: Array<{ day: string; kind: string; amountUsd: string }>;
  aiByModel: Array<{ surface: string; model: string; calls: number | null; tokens: number | null; costUsd: string }>;
}

const addDay = (s: string) => new Date(Date.parse(`${s}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const sum = (xs: string[]) => xs.reduce((a, x) => a + Number(x), 0);

/** Raw METRA AI platform data (top-ups, balance spending, AI usage). Money itself is under Income via TriBit. */
export function MetraPage() {
  const [tab, setTab] = useState('users');
  return (
    <>
      <PageHeader title={t('Users & departments')} description={t('Who uses METRA: users, CRM and Content, connections and AI models; then revenue, AI cost and markup per department.')} />
      <Tabs value={tab} onValueChange={setTab} tabs={[{ value: 'users', label: t('Users') }, { value: 'analytics', label: t('Departments: money') }, { value: 'data', label: t('Raw data') }]}>
        <TabPanel value="users"><MetraUsersView /></TabPanel>
        <TabPanel value="analytics"><MetraAnalytics /></TabPanel>
        <TabPanel value="data"><MetraRawData /></TabPanel>
      </Tabs>
    </>
  );
}

function MetraRawData() {
  const [period, setPeriod] = useState<PeriodValue>({ preset: 'month' });
  const r = periodRange(period);
  const qs = r.from && r.to ? `?from=${r.from}&to=${addDay(r.to)}` : '';
  const q = useQuery({ queryKey: ['metra', qs], queryFn: () => api.get<MetraData>(`/metra${qs}`) });
  const d = q.data;
  const ai = (surface: string) => (d?.aiByModel ?? []).filter((m) => m.surface === surface);

  return (
    <>
      <div className="mb-4 flex justify-end"><PeriodFilter value={period} onChange={setPeriod} /></div>
      {q.isPending ? <PageLoader /> : q.isError ? <Alert>{t('Could not load METRA AI data.')}</Alert> : d && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard label={t('Top-ups')} explanation={t('METRA balance top-ups in the period.')} value={formatMoney(d.topups.amountUsd)} footnote={t('{0} payments, {1} customers', { 0: d.topups.count, 1: d.topups.customers })} />
            <KpiCard label={t('Balance spent')} explanation={t('What customers spent from their METRA balance (1 coin = 1 USD).')} value={formatMoney(sum(d.spendByKind.map((s) => s.amountUsd)))} />
            <KpiCard label={t('AI cost: posts')} explanation={t('Estimated provider cost of post generation.')} value={formatMoney(sum(ai('posts').map((m) => m.costUsd)))} />
            <KpiCard label={t('AI cost: CRM')} explanation={t('Provider cost of CRM funnel replies.')} value={formatMoney(sum(ai('crm').map((m) => m.costUsd)))} />
          </div>

          <Card className="p-5">
            <h3 className="mb-3 text-[15px] font-semibold">{t('Balance spending by category')}</h3>
            <Table>
              <THead><Tr><Th>{t('Category')}</Th><Th numeric>{t('Transactions')}</Th><Th numeric>{t('Amount')}</Th></Tr></THead>
              <TBody>{d.spendByKind.map((s) => (
                <Tr key={s.kind}><Td><code>{s.kind}</code></Td><Td numeric>{s.transactions}</Td><Td numeric>{formatMoney(s.amountUsd)}</Td></Tr>
              ))}</TBody>
            </Table>
          </Card>

          {(['crm', 'posts'] as const).map((surface) => (
            <Card key={surface} className="p-5">
              <h3 className="mb-3 text-[15px] font-semibold">{surface === 'crm' ? t('CRM: AI models') : t('Posts: AI models')}</h3>
              <Table>
                <THead><Tr><Th>{t('Model')}</Th><Th numeric>{t('Calls')}</Th><Th numeric>{t('Tokens')}</Th><Th numeric>{t('Cost')}</Th></Tr></THead>
                <TBody>{ai(surface).map((m) => (
                  <Tr key={m.model}><Td><code>{m.model}</code></Td><Td numeric>{m.calls ?? '—'}</Td><Td numeric>{m.tokens ?? '—'}</Td><Td numeric>{formatMoney(m.costUsd)}</Td></Tr>
                ))}</TBody>
              </Table>
            </Card>
          ))}

          <Card className="p-5">
            <h3 className="mb-3 text-[15px] font-semibold">{t('Top-ups')}</h3>
            <Table>
              <THead><Tr><Th>{t('Date')}</Th><Th>{t('Customer')}</Th><Th>{t('TriBit invoice')}</Th><Th numeric>{t('Amount')}</Th></Tr></THead>
              <TBody>{d.topups.items.map((x) => (
                <Tr key={x.id}><Td>{formatDateTime(x.occurredAt)}</Td><Td>{x.email ?? '—'}</Td><Td><code>{x.invoiceId ?? '—'}</code></Td><Td numeric>{formatMoney(x.amountUsd)}</Td></Tr>
              ))}</TBody>
            </Table>
          </Card>
        </div>
      )}
    </>
  );
}
