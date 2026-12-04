import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Alert, Badge, Card, CardHeader, KpiCard, PageLoader, Table, TBody, Td, Th, THead, Tr } from '@/components/ui';
import { axisDate } from '@/components/charts/TrendCharts';
import { AXIS_TEXT, GRID } from '@/components/charts/theme';
import { Segmented } from '@/components/Segmented';
import { DEPT_COLOR, DEPT_LABEL } from './MetraAnalytics';
import { api } from '@/lib/api';
import { formatDate, formatMoney } from '@/lib/format';
import { t } from '@/lib/i18n';

type Dept = 'crm' | 'content';
type Status = 'active' | 'sleeping' | 'lost';
interface Model { model: string; provider: string | null; calls: number | null; cost: string; days: number; lastOn: string; costShare: string | null }
interface DeptNow { usersYesterday: number; usersAvg7: number; usersMax30: number; revenue30: string }
export interface MetraUsers {
  today: string; activeDays: number;
  totals: { total: number; active: number; sleeping: number; lost: number; returning: number; repeatBuyers: number; newLast30: number; returnedLast30: number };
  departments: {
    crm: DeptNow & { connections: { crmAccounts: number; bots: number } };
    content: DeptNow & { connections: { channels: number; posts: number } };
  };
  daily: Array<{ day: string; crm: number; content: number; partial: boolean }>;
  models: Record<Dept, Model[]>;
  users: Array<{ id: string; email: string | null; firstOn: string; lastOn: string; topups: number; months: number; paid: string; paid30: string; status: Status; returning: boolean }>;
}

export const useMetraUsers = () => useQuery({ queryKey: ['metra-users'], queryFn: () => api.get<MetraUsers>('/metra/users') });

const STATUS: Record<Status, { label: string; tone: 'positive' | 'warning' | 'neutral' }> = {
  active: { label: t('Active'), tone: 'positive' },
  sleeping: { label: t('Sleeping'), tone: 'warning' },
  lost: { label: t('Gone'), tone: 'neutral' },
};
const fmtDay = axisDate('day');
const axisProps = { tick: { fill: AXIS_TEXT, fontSize: 11.5 }, tickLine: false, axisLine: false } as const;

function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[12.5px] text-ink-subtle">{label}</dt>
      <dd className="text-[20px] font-semibold leading-tight tabular">{value}</dd>
      {hint && <dd className="text-[12px] text-ink-faint">{hint}</dd>}
    </div>
  );
}

function DeptCard({ dept, d }: { dept: Dept; d: MetraUsers }) {
  const now = d.departments[dept];
  const models = d.models[dept];
  return (
    <Card className="flex min-w-0 flex-col">
      <CardHeader title={<span className="flex items-center gap-2"><span className="size-3 rounded-sm" style={{ background: DEPT_COLOR[dept] }} />{DEPT_LABEL[dept]}</span>}
        description={t('Customers spent {0} here in the last 30 days', { 0: formatMoney(now.revenue30) })} />
      <dl className="grid grid-cols-2 gap-4 border-b border-border px-5 py-4 sm:grid-cols-4 [&>*]:min-w-0">
        <Stat label={t('Users yesterday')} value={now.usersYesterday} />
        <Stat label={t('Per day, 7 days')} value={now.usersAvg7} hint={t('average')} />
        {dept === 'crm' ? <>
          <Stat label={t('CRM accounts')} value={d.departments.crm.connections.crmAccounts} hint={t('paid in 30 days')} />
          <Stat label={t('Bots')} value={d.departments.crm.connections.bots} hint={t('paid in 30 days')} />
        </> : <>
          <Stat label={t('Channels')} value={d.departments.content.connections.channels} hint={t('paid in 30 days')} />
          <Stat label={t('Posts')} value={d.departments.content.connections.posts} hint={t('in 30 days')} />
        </>}
      </dl>
      <div className="px-5 pt-4 text-[13px] font-medium text-ink-muted">{t('AI models in the last 30 days')}</div>
      {models.length ? (
        <Table>
          <THead><Tr><Th>{t('Model')}</Th><Th numeric>{t('Calls')}</Th><Th numeric>{t('AI cost')}</Th><Th numeric>{t('Share of cost')}</Th></Tr></THead>
          <TBody>{models.map((m) => (
            <Tr key={m.model}>
              <Td><code className="text-[12px]">{m.model}</code></Td>
              <Td numeric>{m.calls?.toLocaleString() ?? '—'}</Td>
              <Td numeric>{formatMoney(m.cost)}</Td>
              <Td numeric>{m.costShare ? `${m.costShare}%` : '—'}</Td>
            </Tr>
          ))}</TBody>
        </Table>
      ) : <p className="px-5 py-5 text-[13px] text-ink-subtle">{t('No AI usage in the last 30 days.')}</p>}
    </Card>
  );
}

function DailyChart({ d }: { d: MetraUsers }) {
  return (
    <Card className="min-w-0">
      <CardHeader title={t('Users per day: CRM and Content')}
        tip={t('How many people used each department each day (METRA counts who was charged that day). Content = the largest number among post types that day.')}
        description={<span className="flex flex-wrap gap-4">{(['crm', 'content'] as const).map((k) => (
          <span key={k} className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded" style={{ background: DEPT_COLOR[k] }} />{DEPT_LABEL[k]}</span>
        ))}</span>} />
      <div className="px-2 pb-4">
        <ResponsiveContainer width="100%" height={220}>
          <LineChart data={d.daily} margin={{ left: 0, right: 16, top: 8 }}>
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis dataKey="day" tickFormatter={fmtDay} {...axisProps} minTickGap={24} />
            <YAxis allowDecimals={false} {...axisProps} width={32} />
            <Tooltip content={({ active, payload, label }) => active && payload?.length ? (
              <div className="rounded-lg border border-border bg-surface px-3 py-2 text-[12.5px] shadow-pop">
                <div className="mb-1 font-medium text-ink">{formatDate(String(label))}</div>
                {(['crm', 'content'] as const).map((k) => (
                  <div key={k} className="flex items-center gap-2 text-ink-muted"><span className="size-2.5 rounded-sm" style={{ background: DEPT_COLOR[k] }} />{DEPT_LABEL[k]}: <span className="font-medium text-ink tabular">{String(payload.find((p) => p.dataKey === k)?.value ?? 0)}</span></div>
                ))}
              </div>
            ) : null} />
            <Line dataKey="crm" stroke={DEPT_COLOR.crm} strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line dataKey="content" stroke={DEPT_COLOR.content} strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}

function UsersTable({ d }: { d: MetraUsers }) {
  const [filter, setFilter] = useState<'all' | Status>('all');
  const rows = d.users.filter((u) => filter === 'all' || u.status === filter);
  return (
    <Card className="min-w-0">
      <CardHeader title={t('Paying users')}
        tip={t('Everyone who has topped up a METRA balance. Active: paid in the last 30 days. Sleeping: 30–60 days ago. Gone: more than 60 days ago.')}
        actions={<Segmented label={t('Status')} value={filter} onChange={setFilter} options={[
          { value: 'all', label: t('All ({0})', { 0: d.totals.total }) }, { value: 'active', label: `${STATUS.active.label} (${d.totals.active})` },
          { value: 'sleeping', label: `${STATUS.sleeping.label} (${d.totals.sleeping})` }, { value: 'lost', label: `${STATUS.lost.label} (${d.totals.lost})` },
        ]} />} />
      <div className="overflow-x-auto">
        <Table>
          <THead><Tr><Th>{t('User')}</Th><Th>{t('Status')}</Th><Th>{t('First payment')}</Th><Th>{t('Last payment')}</Th><Th numeric>{t('Top-ups')}</Th><Th numeric>{t('Paid in 30 days')}</Th><Th numeric>{t('Paid in total')}</Th></Tr></THead>
          <TBody>{rows.map((u) => (
            <Tr key={u.id}>
              <Td><span className="font-medium">{u.email ?? u.id}</span>{u.returning && <Badge tone="info" className="ml-2">{t('returning')}</Badge>}</Td>
              <Td><Badge tone={STATUS[u.status].tone}>{STATUS[u.status].label}</Badge></Td>
              <Td>{formatDate(u.firstOn)}</Td>
              <Td>{formatDate(u.lastOn)}</Td>
              <Td numeric>{u.topups}</Td>
              <Td numeric>{Number(u.paid30) ? formatMoney(u.paid30) : '—'}</Td>
              <Td numeric className="font-medium">{formatMoney(u.paid)}</Td>
            </Tr>
          ))}</TBody>
        </Table>
      </div>
    </Card>
  );
}

/** Who the METRA users are and what they use: totals, CRM vs Content, connections, models, the list. */
export function MetraUsersView() {
  const q = useMetraUsers();
  const d = q.data;
  if (q.isPending) return <PageLoader />;
  if (q.isError || !d) return <Alert>{t('Could not load METRA AI data.')}</Alert>;
  if (!d.totals.total) return <Alert tone="info">{t('No METRA users yet. They appear after the first METRA AI sync (Integrations).')}</Alert>;
  const tt = d.totals;
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard label={t('Users in total')} value={tt.total}
          explanation={t('Everyone who has ever topped up a METRA balance. Registered users who never paid are not in METRA’s export.')}
          footnote={t('{0} sleeping · {1} gone', { 0: tt.sleeping, 1: tt.lost })} />
        <KpiCard label={t('Active users')} value={tt.active}
          explanation={t('Paid in the last 30 days. METRA is prepaid, so a payment is the clearest sign someone is using it.')}
          footnote={t('{0}% of all', { 0: Math.round((tt.active / tt.total) * 100) })} />
        <KpiCard label={t('Returning users')} value={tt.returning}
          explanation={t('Paid in two or more different months: they came back after the first month.')}
          footnote={t('{0} topped up more than once', { 0: tt.repeatBuyers })} />
        <KpiCard label={t('New in 30 days')} value={tt.newLast30}
          explanation={t('First payment ever in the last 30 days.')}
          footnote={t('{0} earlier users paid again', { 0: tt.returnedLast30 })} />
      </div>

      <DailyChart d={d} />

      <div className="grid gap-6 xl:grid-cols-2 [&>*]:min-w-0">
        <DeptCard dept="crm" d={d} />
        <DeptCard dept="content" d={d} />
      </div>

      <Alert tone="info">
        {t('Which model each user runs and how many accounts each user has connected is not in METRA’s export yet: METRA sends totals per day. To show it per user, METRA’s export needs a per-user section (user, department, model, connected accounts). Ask the METRA developer to add it, and it will appear here.')}
      </Alert>

      <UsersTable d={d} />
    </div>
  );
}
