import { useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { ForecastScenario } from '@metra/shared';
import { Alert, Badge, Button, Card, CardHeader, InfoTip, Input, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formError } from '@/lib/form';
import { useFinanceMutation } from '@/features/finance/api';
import type { AssumptionKey, Assumptions, Forecast } from './api';
import { t, enumLabel } from '@/lib/i18n';

type NumKey = Exclude<AssumptionKey, 'revenueModel' | 'includeRecurring' | 'includePlanned'>;
interface FieldDef { key: NumKey; label: string; unit: '$' | '%' | '#'; tip: string; show?: 'customers' | 'growth' }

const GROUPS: Array<{ title: string; fields: FieldDef[] }> = [
  {
    title: t('Revenue'),
    fields: [
      { key: 'baseMonthlyRevenue', label: t('Starting monthly revenue'), unit: '$', show: 'growth', tip: t('Average monthly revenue (after refunds) of the last complete months.') },
      { key: 'revenueGrowthPct', label: t('Revenue growth per month'), unit: '%', show: 'growth', tip: t('Average month-over-month change in revenue. Negative means shrinking.') },
      { key: 'startingCustomers', label: t('Customers today'), unit: '#', show: 'customers', tip: t('Active paying customers at the start of the forecast.') },
      { key: 'newCustomersPerMonth', label: t('New customers per month'), unit: '#', show: 'customers', tip: t('Customers you expect to win each month.') },
      { key: 'churnRatePct', label: t('Churn per month'), unit: '%', show: 'customers', tip: t('Share of customers who leave each month.') },
      { key: 'arpu', label: t('Revenue per customer per month'), unit: '$', show: 'customers', tip: t('ARPU: average monthly revenue per paying customer.') },
      { key: 'feeRatePct', label: t('Payment fees'), unit: '%', tip: t('Processing fees as a share of revenue.') },
    ],
  },
  {
    title: t('Costs per month'),
    fields: [
      { key: 'aiCostPct', label: t('AI cost, % of revenue'), unit: '%', tip: t('AI provider cost (OpenRouter etc.) as a share of revenue: grows together with usage. From the last complete months: AI expenses ÷ revenue.') },
      { key: 'marketingMonthly', label: t('Marketing budget'), unit: '$', tip: t('Planned marketing spend per month. Enter what you intend to spend (ads, influencers…) to see its effect on profit and cash.') },
      { key: 'salariesMonthly', label: t('Salaries & team'), unit: '$', tip: t('Salaries agreed with the active team (Team page, monthly equivalent). Bonuses from profit are calculated separately.') },
      { key: 'otherCostsMonthly', label: t('Other variable costs'), unit: '$', tip: t('All other one-off spending per month, excluding recurring bills and planned expenses.') },
      { key: 'costGrowthPct', label: t('Other costs growth per month'), unit: '%', tip: t('How fast other variable costs grow each month.') },
    ],
  },
];

function SourceTag({ source }: { source: 'data' | 'default' | 'edited' | 'scenario' }) {
  return {
    data: <Badge tone="info">{t('From your data')}</Badge>,
    default: <Badge>{t('Default')}</Badge>,
    edited: <Badge tone="brand">{t('Edited')}</Badge>,
    scenario: <Badge tone="warning">{t('Scenario-adjusted')}</Badge>,
  }[source];
}

function NumberInput({ value, unit, disabled, onCommit }: { value: number; unit: '$' | '%' | '#'; disabled: boolean; onCommit: (n: number) => void }) {
  const str = String(Math.round(value * 100) / 100);
  const [v, setV] = useState(str);
  useEffect(() => setV(str), [str]);
  const commit = () => {
    const n = Number(v.replace(/[,\s$%]/g, ''));
    if (v.trim() === '' || !Number.isFinite(n)) return setV(str);
    if (n !== Number(str)) onCommit(n);
  };
  return (
    <div className="relative">
      {unit === '$' && <span className="pointer-events-none absolute left-2.5 top-2 text-[13px] text-ink-faint">$</span>}
      <Input className={cn('h-8 w-28 text-right tabular', unit === '$' && 'pl-6', unit === '%' && 'pr-6')} inputMode="decimal" value={v} disabled={disabled}
        onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
      {unit === '%' && <span className="pointer-events-none absolute right-2.5 top-2 text-[13px] text-ink-faint">%</span>}
    </div>
  );
}

export function AssumptionsEditor({ forecast, scenario, canWrite }: { forecast: Forecast; scenario: ForecastScenario; canWrite: boolean }) {
  const sc = forecast.scenarios[scenario];
  const a = sc.assumptions;
  const save = useFinanceMutation((overrides: Partial<Assumptions>) => api.put(`/forecast/assumptions/${scenario}`, overrides));

  const setValue = (key: AssumptionKey, value: number | boolean | string) => {
    const next = { ...sc.overrides } as Partial<Assumptions>;
    if (value === sc.defaults[key]) delete next[key];
    else next[key] = value;
    save.mutate(next);
  };
  const reset = (key: AssumptionKey) => {
    const next = { ...sc.overrides } as Partial<Assumptions>;
    delete next[key];
    save.mutate(next);
  };
  const source = (key: AssumptionKey) =>
    key in sc.overrides ? 'edited' as const
      : scenario !== 'base' && sc.defaults[key] !== forecast.scenarios.base.defaults[key] ? 'scenario' as const
        : forecast.baseline.sources[key];
  const edited = Object.keys(sc.overrides).length;
  const model = a.revenueModel as 'customers' | 'growth';

  const row = (key: AssumptionKey, label: string, tip: string, control: React.ReactNode) => (
    <li key={key} className="flex items-center gap-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-[13px]">{label}<InfoTip>{tip}</InfoTip></div>
        <div className="mt-1"><SourceTag source={source(key)} /></div>
      </div>
      {control}
      <button type="button" aria-label={t('Reset {0}', { 0: label })} title={t('Back to the value from your data')}
        className={cn('rounded p-1 text-ink-faint hover:text-ink', !(key in sc.overrides) && 'invisible')} disabled={!canWrite} onClick={() => reset(key)}>
        <RotateCcw className="size-3.5" />
      </button>
    </li>
  );

  return (
    <Card>
      <CardHeader
        title={t('Assumptions')}
        tip={t('Starting values come from your last complete months of data. Change any of them to test \'what if\'. Changes are saved per scenario and never touch your actual records.')}
        description={`${t('Scenario: {0}', { 0: enumLabel(scenario) })}${edited ? ` · ${t('edited: {0}', { 0: edited })}` : ''}`}
        actions={canWrite && edited > 0 && (
          <Button size="sm" variant="ghost" loading={save.isPending} onClick={() => save.mutate({})}><RotateCcw className="size-3.5" />{t('Reset all')}</Button>
        )}
      />
      <div className="px-5 pb-4">
        {save.error && <div className="mb-2"><Alert>{formError(save.error)}</Alert></div>}
        <ul className="divide-y divide-border">
          {row('revenueModel', t("Revenue model"), "'Growth rate' extends your revenue trend. 'Customers × ARPU' builds revenue from customers, churn and price.", (
            <Select className="h-8 w-40" value={model} disabled={!canWrite} onChange={(e) => setValue('revenueModel', e.target.value)}>
              <option value="growth">{t('Growth rate')}</option>
              <option value="customers">{t('Customers × ARPU')}</option>
            </Select>
          ))}
        </ul>
        {GROUPS.map((g) => (
          <div key={g.title} className="mt-3">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">{g.title}</h4>
            <ul className="divide-y divide-border">
              {g.fields.filter((f) => !f.show || f.show === model).map((f) =>
                row(f.key, f.label, f.tip, <NumberInput value={a[f.key] as number} unit={f.unit} disabled={!canWrite || save.isPending} onCommit={(n) => setValue(f.key, n)} />))}
            </ul>
          </div>
        ))}
        <div className="mt-3">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">{t('Bonuses from profit')}</h4>
          {forecast.baseline.profitShares.length ? (
            <ul className="divide-y divide-border text-[13px]">
              {forecast.baseline.profitShares.map((p) => (
                <li key={p.name} className="py-2.5">{t('{0}: {1}% of net profit', { 0: p.name, 1: p.pct })}{p.minRevenue !== null ? ` · ${t('from {0} revenue per month', { 0: '$' + p.minRevenue.toLocaleString() })}` : ''}</li>
              ))}
            </ul>
          ) : <p className="py-2.5 text-[13px] text-ink-subtle">{t('None. Set a bonus on the Team page (Bonus: % of net profit).')}</p>}
        </div>
        <div className="mt-3">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">{t('Scheduled costs')}</h4>
          <ul className="divide-y divide-border">
            {([['includeRecurring', t("Include recurring expenses"), t("Adds every active recurring expense on its schedule.")],
              ['includePlanned', t("Include planned expenses"), t("Adds open planned expenses in the month they are due.")]] as const).map(([key, label, tip]) =>
              row(key, label, tip, <input type="checkbox" className="size-4 accent-brand-600" checked={!!a[key]} disabled={!canWrite} onChange={(e) => setValue(key, e.target.checked)} />))}
          </ul>
        </div>
      </div>
    </Card>
  );
}
