import { useMemo, useState } from 'react';
import { FORECAST_HORIZONS, FORECAST_SCENARIOS, type ForecastScenario } from '@metra/shared';
import { Alert, Card, CardHeader, KpiCard, PageHeader, PageLoader, Spinner, Table, TBody, Td, Th, THead, Tr } from '@/components/ui';
import { ChartFrame } from '@/components/charts/ChartFrame';
import { ProjectionChart, ScenarioCashChart, type CashRow, type ProjectionRow } from '@/components/charts/ForecastCharts';
import { SCENARIO, SERIES } from '@/components/charts/theme';
import { cn } from '@/lib/cn';
import { formatMoney } from '@/lib/format';
import { useMe } from '@/features/auth/useAuth';
import { useForecast } from './api';
import { AssumptionsEditor } from './AssumptionsEditor';
import { Segmented } from '@/components/Segmented';
import { t, tServer, intlLocale, count } from '@/lib/i18n';

const LABEL: Record<ForecastScenario, string> = { conservative: t('Conservative'), base: t('Base'), aggressive: t('Aggressive') };
const DESC: Record<ForecastScenario, string> = {
  conservative: t("Half the new customers and growth, 1.5× churn, costs grow 1% faster."),
  base: t("Your recent trend continued as it is."),
  aggressive: '1.5× new customers and growth, 30% less churn.',
};
const monthName = (m: string | null) => (m ? new Date(m.slice(0, 10) + 'T00:00:00').toLocaleDateString(intlLocale, { month: 'short', year: 'numeric' }) : '—');
const money = (v: unknown) => formatMoney(v as number);
const wholeFmt = new Intl.NumberFormat(intlLocale, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const whole = (v: number) => wholeFmt.format(v);

export function ForecastPage() {
  const { data: me } = useMe();
  const canWrite = me?.organization.role !== 'viewer';
  const [horizon, setHorizon] = useState(12);
  const [scenario, setScenario] = useState<ForecastScenario>('base');
  const q = useForecast(horizon);
  const f = q.data;
  const sc = f?.scenarios[scenario];

  const projection = useMemo<ProjectionRow[]>(() => {
    if (!f || !sc) return [];
    const firstData = f.actuals.findIndex((a) => a.revenue !== 0 || a.costs !== 0);
    const complete = (firstData < 0 ? [] : f.actuals.slice(firstData)).filter((a) => !a.partial);
    const rows: ProjectionRow[] = complete.map((a, i) => {
      const last = i === complete.length - 1;
      return { month: a.month, revenueActual: a.revenue, costsActual: a.costs, revenueProjected: last ? a.revenue : null, costsProjected: last ? a.costs : null };
    });
    const current = f.actuals.find((a) => a.partial);
    if (current) rows.push({ month: current.month, revenueActual: null, costsActual: null, revenueProjected: null, costsProjected: null });
    for (const m of sc.months) rows.push({ month: m.month, revenueActual: null, costsActual: null, revenueProjected: m.revenue, costsProjected: m.costs });
    return rows;
  }, [f, sc]);

  const cash = useMemo<CashRow[]>(() => (f ? f.scenarios.base.months.map((m, i) => ({
    month: m.month, base: m.cash, conservative: f.scenarios.conservative.months[i]!.cash, aggressive: f.scenarios.aggressive.months[i]!.cash,
  })) : []), [f]);

  if (q.isPending) return <PageLoader />;
  if (q.error || !f || !sc) return <Alert>{t('Could not load the forecast.')}</Alert>;
  const s = sc.summary;
  const todayMonth = f.actuals.find((a) => a.partial)?.month ?? f.startMonth;

  return (
    <>
      <PageHeader
        title={t('Financial Forecast')}
        description={t('A projection of revenue, costs, profit and cash for the months ahead. It is an estimate built from your recent data and the assumptions below — not actual results.')}
        actions={<>
          {q.isFetching && <Spinner className="size-4" />}
          <Segmented label={t('Horizon')} value={horizon} onChange={setHorizon} options={FORECAST_HORIZONS.map((h) => ({ value: h, label: `${h} mo` }))} />
        </>}
      />
      {f.warnings.map((w) => <div key={w} className="mb-3"><Alert tone="warning">{tServer(w)}</Alert></div>)}

      <div className="mb-5 flex flex-wrap items-center gap-3">
        <Segmented label={t('Scenario')} value={scenario} onChange={setScenario} options={FORECAST_SCENARIOS.map((x) => ({ value: x, label: LABEL[x] }))} />
        <span className="text-[13px] text-ink-subtle">{DESC[scenario]}</span>
      </div>

      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label={t('Cash at end')} explanation={t('Projected cash balance at the end of {0}: today\'s account balances plus every projected month\'s profit.', { 0: monthName(sc.months.at(-1)?.month ?? null) })}
          value={formatMoney(s.endingCash)} footnote={t('starts at {0}', { 0: formatMoney(f.baseline.startingCash) })} />
        <KpiCard label={t('Profit over {0} months', { 0: horizon })} explanation={t('Sum of projected monthly profit (revenue − all projected costs).')} value={formatMoney(s.profit)} />
        <KpiCard label={t('Revenue over period')} explanation={t('Sum of projected monthly revenue.')} value={formatMoney(s.revenue)} />
        <KpiCard label={t('Cash runway')} explanation={t('The first projected month in which cash drops below zero, if any.')}
          value={s.cashRunsOutIn ? <span className="text-negative">{monthName(s.cashRunsOutIn)}</span> : <span className="text-positive">{t('Not within')} {horizon} {t('mo')}</span>}
          footnote={`lowest: ${formatMoney(s.lowestCash)} in ${monthName(s.lowestCashMonth)}`} />
      </div>

      <div className="mb-5 grid gap-5 xl:grid-cols-3">
        <div className="flex flex-col gap-5 xl:order-last xl:col-span-2">
          <ChartFrame
            title={t('Revenue & costs')}
            tip={t('Solid lines are actual results of complete months. Dashed lines are the projection. The current month is still in progress, so it is not plotted.')}
            description={<>{t('Solid = actual · dashed = projected ({0})', { 0: LABEL[scenario].toLowerCase() })}</>}
            legend={[{ label: t('Revenue'), color: SERIES.revenue }, { label: t('Costs'), color: SERIES.costs }]}
            table={{
              columns: [
                { key: 'month', label: t('Month'), format: (v) => monthName(v as string) },
                { key: 'type', label: t('Type') },
                { key: 'revenue', label: t('Revenue'), numeric: true, format: money },
                { key: 'costs', label: t('Costs'), numeric: true, format: money },
              ],
              rows: [
                ...f.actuals.filter((a, i, all) => all.slice(0, i + 1).some((x) => x.revenue !== 0 || x.costs !== 0)).map((a) => ({ month: a.month, type: a.partial ? t("Actual (month to date)") : 'Actual', revenue: a.revenue, costs: a.costs })),
                ...sc.months.map((m) => ({ month: m.month, type: 'Projected', revenue: m.revenue, costs: m.costs })),
              ],
            }}
          >
            <ProjectionChart data={projection} todayMonth={todayMonth} />
          </ChartFrame>
          <ChartFrame
            title={t('Cash balance by scenario')}
            tip={t('Projected cash at the end of each month in all three scenarios. Below the zero line means the business would run out of cash.')}
            legend={FORECAST_SCENARIOS.map((x) => ({ label: LABEL[x], color: SCENARIO[x] }))}
            table={{
              columns: [
                { key: 'month', label: t('Month'), format: (v) => monthName(v as string) },
                ...FORECAST_SCENARIOS.map((x) => ({ key: x, label: LABEL[x], numeric: true, format: money })),
              ],
              rows: cash,
            }}
          >
            <ScenarioCashChart data={cash} selected={scenario} />
          </ChartFrame>
        </div>
        <div>
          <AssumptionsEditor forecast={f} scenario={scenario} canWrite={canWrite} />
          <p className="mt-2 px-1 text-xs text-ink-subtle">
            {f.baseline.historyMonths > 0
              ? <>{t('Based on {0} since {1}.', { 0: count(f.baseline.historyMonths, 'complete month', 'complete months'), 1: monthName(f.baseline.historyFrom) })} </>
              : null}
            {t('Expenses already tied to a recurring schedule or a planned item are not double-counted in the monthly costs.')}
          </p>
        </div>
      </div>

      <Card>
        <CardHeader title={t('Month by month')} tip={t('Every projected month for the selected scenario. All values are estimates.')} description={t('Scenario: {0}', { 0: LABEL[scenario] })} />
        <div className="max-h-[560px] overflow-auto">
          <Table>
            <THead>
              <tr>
                <Th>{t('Month')}</Th><Th numeric>{t('Revenue')}</Th><Th numeric>{t('AI')}</Th><Th numeric>{t('Marketing')}</Th><Th numeric>{t('Team')}</Th><Th numeric>{t('Bonuses')}</Th><Th numeric>{t('Recurring')}</Th><Th numeric>{t('Planned')}</Th>
                <Th numeric>{t('Other + fees')}</Th><Th numeric>{t('Profit')}</Th><Th numeric>{t('Cash')}</Th>
                {(sc.assumptions.revenueModel === 'customers') && <Th numeric>{t('Customers')}</Th>}
              </tr>
            </THead>
            <TBody>
              {sc.months.map((m) => (
                <Tr key={m.month}>
                  <Td className="whitespace-nowrap font-medium">{monthName(m.month)}</Td>
                  <Td numeric>{whole(m.revenue)}</Td>
                  <Td numeric className="text-ink-muted">{whole(m.aiCost)}</Td>
                  <Td numeric className="text-ink-muted">{whole(m.marketing)}</Td>
                  <Td numeric className="text-ink-muted">{whole(m.salaries)}</Td>
                  <Td numeric className="text-ink-muted">{whole(m.bonuses)}</Td>
                  <Td numeric className="text-ink-muted">{whole(m.recurring)}</Td>
                  <Td numeric className="text-ink-muted">{whole(m.planned)}</Td>
                  <Td numeric className="text-ink-muted">{whole(m.otherCosts + m.fees)}</Td>
                  <Td numeric className={cn('font-medium', m.profit < 0 && 'text-negative')}>{whole(m.profit)}</Td>
                  <Td numeric className={cn(m.cash < 0 && 'text-negative')}>{whole(m.cash)}</Td>
                  {(sc.assumptions.revenueModel === 'customers') && <Td numeric>{Math.round(m.customers)}</Td>}
                </Tr>
              ))}
            </TBody>
          </Table>
        </div>
      </Card>
    </>
  );
}
