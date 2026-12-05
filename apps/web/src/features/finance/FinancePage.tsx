import { useEffect, useState } from 'react';
import { ArrowRight, Bitcoin, Building2, Coins, CreditCard, Landmark, Plus, Wallet } from 'lucide-react';
import { ACCOUNT_TYPES, CRYPTO_PAYMENT_STATUSES, SETTLEMENT_STATUSES } from '@metra/shared';
import {
  Alert, Badge, Button, Card, CardHeader, ConfirmDialog, Dialog, EmptyState, Field, InfoTip, Input, KpiCard, PageHeader,
  Select, Spinner, StatusBadge, Table, TabPanel, Tabs, TBody, Td, Textarea, Th, THead, Tr, SourceBadge,
} from '@/components/ui';
import { api } from '@/lib/api';
import { clean, fieldErrors, formError, todayISO, useFormState } from '@/lib/form';
import { formatDate, formatMoney } from '@/lib/format';
import { useMe } from '@/features/auth/useAuth';
import {
  useAccounts, useCryptoList, useFinanceMutation, useRates, useReference, useTransfers, type Account, type CryptoTx, type Transfer,
} from './api';
import { CurrencyField, SimpleSelect } from './fields';
import { RowMenu } from './RowMenu';
import { t, enumLabel, intlLocale, plural } from '@/lib/i18n';

const TYPE_ICON: Record<string, typeof Wallet> = { bank: Landmark, cash: Coins, crypto_wallet: Bitcoin, payment_provider: Building2, card: CreditCard, other: Wallet };

export function FinancePage() {
  const [tab, setTab] = useState('accounts');
  return (
    <>
      <PageHeader title={t('Accounts & balances')} description={t('Where the money is: TriBit, the main wallet, the bank. Balances, transfers between them and exchange rates.')} />
      <Tabs value={tab} onValueChange={setTab} tabs={[
        { value: 'accounts', label: t('Accounts') }, { value: 'transfers', label: t('Transfers') },
        { value: 'crypto', label: t('Crypto payments') }, { value: 'rates', label: t('Exchange rates') },
      ]}>
        <TabPanel value="accounts"><AccountsTab /></TabPanel>
        <TabPanel value="transfers"><TransfersTab /></TabPanel>
        <TabPanel value="crypto"><CryptoTab /></TabPanel>
        <TabPanel value="rates"><RatesTab /></TabPanel>
      </Tabs>
    </>
  );
}

const useCanWrite = () => useMe().data?.organization.role !== 'viewer';

// ---------------------------------------------------------------- Accounts
function AccountsTab() {
  const accounts = useAccounts();
  const canWrite = useCanWrite();
  const [editing, setEditing] = useState<Account | null | 'new'>(null);
  const [deleting, setDeleting] = useState<Account | null>(null);
  const [reconciling, setReconciling] = useState<Account | null>(null);
  const [transferFrom, setTransferFrom] = useState<Account | null>(null);
  const del = useFinanceMutation((id: string) => api.delete(`/accounts/${id}`));
  const active = (accounts.data ?? []).filter((a) => a.isActive);
  const unvalued = active.filter((a) => a.balanceUsd === null);
  const total = active.reduce((s, a) => s + Number(a.balanceUsd ?? 0), 0);

  if (accounts.isPending) return <div className="flex justify-center p-10"><Spinner /></div>;
  return (
    <>
      <div className="mb-5 grid gap-4 sm:grid-cols-3">
        <KpiCard label={t('Cash balance')} explanation={t('Total money across all active accounts, valued in USD at the latest exchange rate you entered.')}
          value={formatMoney(total)} insufficientData={!active.length || unvalued.length > 0}
          footnote={unvalued.length ? t('Missing rate for {0}', { 0: [...new Set(unvalued.map((a) => a.currency))].join(', ') }) : `${active.length} ${plural(active.length, { one: t('active account'), few: t('active accounts (few)'), many: t('active accounts') })}`} />
      </div>
      {unvalued.length > 0 && <div className="mb-4"><Alert tone="warning">{t('Add an exchange rate for')} {[...new Set(unvalued.map((a) => a.currency))].join(', ')} {t('in the Exchange rates tab to include these balances in USD totals.')}</Alert></div>}
      <Card className="mb-5 p-5">
        <div className="text-[13.5px] font-semibold">{t('How the money moves')}</div>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px]">
          <Badge tone="brand">{t('Customers pay → TriBit')}</Badge><ArrowRight className="size-4 text-ink-faint" />
          <Badge tone="brand">{t('Withdrawal → main METRA wallet')}</Badge><ArrowRight className="size-4 text-ink-faint" />
          <Badge tone="brand">{t('Put aside → bank')}</Badge>
        </div>
        <p className="mt-2 text-[12.5px] text-ink-subtle">{t('Payments land on TriBit automatically, and TriBit withdrawals arrive in the wallet automatically. Moving money from the wallet to the bank: “Transfer”. If a balance here differs from the real one, press “Enter balance” and type the real number: it is fixed from today on.')}</p>
      </Card>
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-[15px] font-semibold">{t('Accounts')}</h3>
        {canWrite && <Button size="sm" variant="secondary" onClick={() => setEditing('new')}><Plus className="size-4" />{t('Add account')}</Button>}
      </div>
      {!accounts.data?.length ? (
        <Card><EmptyState icon={<Wallet className="size-6" />} title={t('No accounts yet')} description={t('Add your bank accounts, cards, crypto wallets and payment-provider balances to track cash.')}
          action={canWrite && <Button onClick={() => setEditing('new')}><Plus className="size-4" />{t('Add account')}</Button>} /></Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {[...accounts.data].sort((a, b) => accountOrder(a) - accountOrder(b) || a.name.localeCompare(b.name)).map((a) => {
            const Icon = TYPE_ICON[a.type] ?? Wallet;
            return (
              <Card key={a.id} className={`flex min-w-0 flex-col p-5 ${a.isActive ? '' : 'opacity-60'}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="rounded-lg bg-surface-muted p-1.5 text-ink-subtle"><Icon className="size-4" /></span>
                    <div className="min-w-0">
                      <div className="truncate font-medium">{a.name} {!a.isActive && <Badge>{t('Inactive')}</Badge>}</div>
                      <div className="truncate text-xs text-ink-subtle">{accountRole(a)}</div>
                    </div>
                  </div>
                  {canWrite && <RowMenu items={[{ label: t('Edit'), onSelect: () => setEditing(a) }, { label: t('Delete'), danger: true, onSelect: () => { del.reset(); setDeleting(a); } }]} />}
                </div>
                <div className={`mt-3 text-[24px] font-semibold tabular ${Number(a.balance) < 0 ? 'text-negative' : ''}`}>{formatMoney(a.balance, a.currency)}</div>
                <div className="text-[12px] text-ink-subtle">
                  {a.currency !== 'USD' && (a.balanceUsd === null ? <span className="text-warning">{t('No rate')}</span> : `≈ ${formatMoney(a.balanceUsd)} · `)}
                  {a.openingBalanceDate ? t('balance fixed on {0}', { 0: formatDate(a.openingBalanceDate) }) : t('counted from all records')}
                </div>
                {canWrite && a.isActive && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" onClick={() => setReconciling(a)}>{t('Enter balance')}</Button>
                    <Button size="sm" variant="ghost" onClick={() => setTransferFrom(a)}><ArrowRight className="size-4" />{t('Transfer')}</Button>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
      <ReconcileAccountDialog account={reconciling} onClose={() => setReconciling(null)} />
      <QuickTransferDialog from={transferFrom} onClose={() => setTransferFrom(null)} />
      <AccountDialog account={editing} onClose={() => setEditing(null)} />
      <ConfirmDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)} title={t('Delete account?')}
        description={t('Accounts with transactions can\'t be deleted — mark them inactive instead.')} loading={del.isPending} error={formError(del.error)}
        onConfirm={() => del.mutate(deleting!.id, { onSuccess: () => setDeleting(null) })} />
    </>
  );
}

const isTriBit = (a: Account) => a.institution === 'TriBit' && a.type === 'payment_provider';
/** TriBit first, then wallets, banks, the rest; OpenRouter last. */
function accountOrder(a: Account) {
  if (isTriBit(a)) return 0;
  if (a.institution === 'OpenRouter') return 5;
  return ({ crypto_wallet: 1, bank: 2, card: 3, cash: 3 } as Record<string, number>)[a.type] ?? 4;
}
function accountRole(a: Account) {
  if (isTriBit(a)) return t('TriBit: customer payments arrive here');
  if (a.institution === 'OpenRouter') return t('OpenRouter: prepaid AI balance');
  if (a.institution === 'TriBit' && a.type === 'crypto_wallet') return t('Main wallet: TriBit withdrawals arrive here');
  return [enumLabel(a.type), a.institution, a.network].filter(Boolean).join(' · ');
}

function ReconcileAccountDialog({ account, onClose }: { account: Account | null; onClose: () => void }) {
  const [value, setValue] = useState('');
  useEffect(() => { if (account) { setValue(''); save.reset(); } }, [account?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useFinanceMutation((v: { id: string; balance: string }) => api.post(`/accounts/${v.id}/reconcile`, { balance: v.balance }));
  const submit = () => account && save.mutate({ id: account.id, balance: value.replace(',', '.') }, { onSuccess: onClose });
  return (
    <Dialog open={!!account} onOpenChange={(o) => !o && onClose()} title={t('Balance of {0}', { 0: account?.name ?? '' })}
      description={t('Type how much is really there now. From today the balance counts from this number; earlier records do not change.')}
      footer={<><Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button><Button loading={save.isPending} onClick={submit}>{t('Save')}</Button></>}>
      <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {formError(save.error) && <Alert>{formError(save.error)}</Alert>}
        <Field label={t('Balance now, {0}', { 0: account?.currency ?? '' })} required error={fieldErrors(save.error).balance}
          hint={account ? t('Calculated now: {0}', { 0: formatMoney(account.balance, account.currency) }) : undefined}>
          {(p) => <Input {...p} inputMode="decimal" autoFocus value={value} onChange={(e) => setValue(e.target.value)} />}
        </Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

function QuickTransferDialog({ from, onClose }: { from: Account | null; onClose: () => void }) {
  const { data: ref_ } = useReference();
  const accounts = (ref_?.accounts ?? []).filter((a) => a.isActive && a.id !== from?.id);
  const f = useFormState({ occurredOn: todayISO(), toAccountId: '', amountSent: '', amountReceived: '', notes: '' });
  useEffect(() => { if (from) { f.setValues({ occurredOn: todayISO(), toAccountId: accounts.find((a) => a.type === 'bank')?.id ?? accounts[0]?.id ?? '', amountSent: '', amountReceived: '', notes: '' }); save.reset(); } }, [from?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useFinanceMutation((v: typeof f.values) => api.post('/transfers', clean({ ...v, fromAccountId: from!.id })));
  const errors = fieldErrors(save.error);
  const to = accounts.find((a) => a.id === f.values.toAccountId);
  const cross = from && to && from.currency !== to.currency;
  return (
    <Dialog open={!!from} onOpenChange={(o) => !o && onClose()} title={t('Transfer from {0}', { 0: from?.name ?? '' })}
      description={t('Moves money between your own accounts. Does not affect profit.')}
      footer={<><Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button><Button loading={save.isPending} onClick={() => save.mutate(f.values, { onSuccess: onClose })}>{t('Save')}</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        {formError(save.error) && <div className="sm:col-span-2"><Alert>{formError(save.error)}</Alert></div>}
        <SimpleSelect label={t('To account')} value={f.values.toAccountId} onChange={(x) => f.set('toAccountId', x)} error={errors.toAccountId} options={accounts.map((a) => ({ id: a.id, name: `${a.name} (${a.currency})` }))} />
        <Field label={t('Date')} required error={errors.occurredOn}>{(p) => <Input {...p} type="date" {...f.bind('occurredOn')} />}</Field>
        <Field label={t('Amount sent{0}', { 0: from ? ` (${from.currency})` : '' })} required error={errors.amountSent}>{(p) => <Input {...p} inputMode="decimal" {...f.bind('amountSent')} />}</Field>
        {cross && <Field label={t('Amount received ({0})', { 0: to!.currency })} required error={errors.amountReceived} hint={t('After conversion and transfer fees.')}>{(p) => <Input {...p} inputMode="decimal" {...f.bind('amountReceived')} />}</Field>}
        <Field label={t('Notes')} className="sm:col-span-2">{(p) => <Textarea {...p} rows={2} {...f.bind('notes')} />}</Field>
      </div>
    </Dialog>
  );
}

function AccountDialog({ account, onClose }: { account: Account | null | 'new'; onClose: () => void }) {
  const { data: ref_ } = useReference();
  const open = account !== null;
  const existing = account && account !== 'new' ? account : null;
  const f = useFormState({ name: '', type: 'bank', currency: 'USD', openingBalance: '0', openingBalanceDate: '', network: '', walletAddress: '', institution: '', isActive: true as boolean, notes: '' });
  useEffect(() => {
    if (!open) return;
    f.setValues(existing ? {
      name: existing.name, type: existing.type, currency: existing.currency, openingBalance: String(Number(existing.openingBalance)),
      openingBalanceDate: existing.openingBalanceDate ?? '', network: existing.network ?? '', walletAddress: existing.walletAddress ?? '',
      institution: existing.institution ?? '', isActive: existing.isActive, notes: existing.notes ?? '',
    } : { name: '', type: 'bank', currency: 'USD', openingBalance: '0', openingBalanceDate: todayISO(), network: '', walletAddress: '', institution: '', isActive: true, notes: '' });
    save.reset();
  }, [open, existing?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useFinanceMutation((v: typeof f.values) => (existing ? api.put(`/accounts/${existing.id}`, clean(v)) : api.post('/accounts', clean(v))));
  const errors = fieldErrors(save.error);
  const v = f.values;
  const crypto = v.type === 'crypto_wallet';
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title={existing ? t('Edit account') : t('Add account')}
      footer={<><Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button><Button loading={save.isPending} onClick={() => save.mutate(v, { onSuccess: onClose })}>{t('Save')}</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        {formError(save.error) && <div className="sm:col-span-2"><Alert>{formError(save.error)}</Alert></div>}
        <Field label={t('Name')} required className="sm:col-span-2" error={errors.name}>{(p) => <Input {...p} placeholder={t('e.g. Wise USD, TriBit USDT wallet')} {...f.bind('name')} />}</Field>
        <Field label={t('Type')} error={errors.type}>{(p) => <Select {...p} {...f.bind('type')}>{ACCOUNT_TYPES.map((tt) => <option key={tt} value={tt}>{enumLabel(tt)}</option>)}</Select>}</Field>
        <CurrencyField ref_={ref_} value={v.currency} onChange={(c) => f.set('currency', c)} error={errors.currency} label={t('Currency / asset')} />
        <Field label={t('Opening balance')} error={errors.openingBalance} tip={t('How much was in the account on the opening date. Only transactions on or after that date change the balance.')}>
          {(p) => <Input {...p} inputMode="decimal" {...f.bind('openingBalance')} />}
        </Field>
        <Field label={t('Opening date')} error={errors.openingBalanceDate}>{(p) => <Input {...p} type="date" {...f.bind('openingBalanceDate')} />}</Field>
        {crypto ? (
          <>
            <Field label={t('Network')}>{(p) => <Input {...p} placeholder={t('TRON, Ethereum, Bitcoin…')} {...f.bind('network')} />}</Field>
            <Field label={t('Wallet address')}>{(p) => <Input {...p} {...f.bind('walletAddress')} />}</Field>
          </>
        ) : (
          <Field label={t('Bank / provider')} className="sm:col-span-2">{(p) => <Input {...p} {...f.bind('institution')} />}</Field>
        )}
        <label className="flex items-center gap-2 text-[13px] sm:col-span-2">
          <input type="checkbox" checked={v.isActive} onChange={(e) => f.set('isActive', e.target.checked)} className="size-4 accent-brand-600" /> {t('Active')}
        </label>
        <Field label={t('Notes')} className="sm:col-span-2">{(p) => <Textarea {...p} rows={2} {...f.bind('notes')} />}</Field>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- Transfers
function TransfersTab() {
  const list = useTransfers();
  const { data: ref_ } = useReference();
  const canWrite = useCanWrite();
  const [editing, setEditing] = useState<Transfer | null | 'new'>(null);
  const [deleting, setDeleting] = useState<Transfer | null>(null);
  const del = useFinanceMutation((id: string) => api.delete(`/transfers/${id}`));
  const f = useFormState({ occurredOn: todayISO(), fromAccountId: '', toAccountId: '', amountSent: '', amountReceived: '', notes: '' });
  const existing = editing && editing !== 'new' ? editing : null;
  useEffect(() => {
    if (!editing) return;
    f.setValues(existing
      ? { occurredOn: existing.occurredOn, fromAccountId: existing.fromAccountId, toAccountId: existing.toAccountId, amountSent: String(Number(existing.amountSent)), amountReceived: String(Number(existing.amountReceived)), notes: existing.notes ?? '' }
      : { occurredOn: todayISO(), fromAccountId: '', toAccountId: '', amountSent: '', amountReceived: '', notes: '' });
    save.reset();
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useFinanceMutation((v: typeof f.values) => (existing ? api.put(`/transfers/${existing.id}`, clean(v)) : api.post('/transfers', clean(v))));
  const errors = fieldErrors(save.error);
  const accounts = ref_?.accounts ?? [];
  const from = accounts.find((a) => a.id === f.values.fromAccountId);
  const to = accounts.find((a) => a.id === f.values.toAccountId);
  const cross = from && to && from.currency !== to.currency;

  return (
    <Card>
      <CardHeader title={t('Transfers between your accounts')} tip={t('Moving money between your own accounts (e.g. exchange → bank). Transfers are never counted as income or expenses.')}
        actions={canWrite && <Button size="sm" disabled={accounts.length < 2} onClick={() => setEditing('new')}><Plus className="size-4" />{t('New transfer')}</Button>} />
      {list.isPending ? <div className="flex justify-center p-10"><Spinner /></div> : !list.data?.length ? (
        <EmptyState title={t('No transfers')} description={accounts.length < 2 ? t('Add at least two accounts first.') : t('Record money moved between your own accounts.')} />
      ) : (
        <Table>
          <THead><tr><Th>{t('Date')}</Th><Th>{t('From → To')}</Th><Th numeric>{t('Sent')}</Th><Th numeric>{t('Received')}</Th><Th className="w-10" /></tr></THead>
          <TBody>
            {list.data.map((tt) => (
              <Tr key={tt.id}>
                <Td className="text-ink-muted">{formatDate(tt.occurredOn)}</Td>
                <Td><span className="inline-flex items-center gap-1.5">{tt.fromAccountName}<ArrowRight className="size-3.5 text-ink-faint" />{tt.toAccountName}</span>{tt.notes && <div className="text-xs text-ink-subtle">{tt.notes}</div>}</Td>
                <Td numeric>{formatMoney(tt.amountSent, tt.currencySent)}</Td>
                <Td numeric>{formatMoney(tt.amountReceived, tt.currencyReceived)}</Td>
                <Td>{canWrite && <RowMenu items={[{ label: t('Edit'), onSelect: () => setEditing(tt) }, { label: t('Delete'), danger: true, onSelect: () => { del.reset(); setDeleting(tt); } }]} />}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)} title={existing ? t('Edit transfer') : t('New transfer')}
        description={t('Moves money between your own accounts. Does not affect profit.')}
        footer={<><Button variant="secondary" onClick={() => setEditing(null)}>{t('Cancel')}</Button><Button loading={save.isPending} onClick={() => save.mutate(f.values, { onSuccess: () => setEditing(null) })}>{t('Save')}</Button></>}>
        <div className="grid gap-4 sm:grid-cols-2">
          {formError(save.error) && <div className="sm:col-span-2"><Alert>{formError(save.error)}</Alert></div>}
          <Field label={t('Date')} required error={errors.occurredOn}>{(p) => <Input {...p} type="date" {...f.bind('occurredOn')} />}</Field>
          <div />
          <SimpleSelect label={t('From account')} value={f.values.fromAccountId} onChange={(x) => f.set('fromAccountId', x)} error={errors.fromAccountId} options={accounts.map((a) => ({ id: a.id, name: `${a.name} (${a.currency})` }))} />
          <SimpleSelect label={t('To account')} value={f.values.toAccountId} onChange={(x) => f.set('toAccountId', x)} error={errors.toAccountId} options={accounts.map((a) => ({ id: a.id, name: `${a.name} (${a.currency})` }))} />
          <Field label={t('Amount sent{0}', { 0: from ? ` (${from.currency})` : '' })} required error={errors.amountSent}>{(p) => <Input {...p} inputMode="decimal" {...f.bind('amountSent')} />}</Field>
          {cross && <Field label={t('Amount received ({0})', { 0: to!.currency })} required error={errors.amountReceived} hint={t('After conversion and transfer fees.')}>{(p) => <Input {...p} inputMode="decimal" {...f.bind('amountReceived')} />}</Field>}
          <Field label={t('Notes')} className="sm:col-span-2">{(p) => <Textarea {...p} rows={2} {...f.bind('notes')} />}</Field>
        </div>
      </Dialog>
      <ConfirmDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)} title={t('Delete transfer?')} description={t('Account balances will be recalculated.')} loading={del.isPending}
        error={formError(del.error)} onConfirm={() => del.mutate(deleting!.id, { onSuccess: () => setDeleting(null) })} />
    </Card>
  );
}

// ---------------------------------------------------------------- Crypto
function CryptoTab() {
  const list = useCryptoList();
  const canWrite = useCanWrite();
  const [editing, setEditing] = useState<CryptoTx | null | 'new'>(null);
  const [deleting, setDeleting] = useState<CryptoTx | null>(null);
  const del = useFinanceMutation((id: string) => api.delete(`/crypto/${id}`));
  const tt = list.data?.totals;
  return (
    <>
      <div className="mb-5 grid gap-4 sm:grid-cols-3">
        <KpiCard label={t('Received (USD value)')} explanation={t('Value of confirmed crypto payments at the exchange rate on the day they arrived.')} value={formatMoney(tt?.grossUsd ?? 0)} />
        <KpiCard label={t('Fees')} explanation={t('Provider fees plus blockchain network fees on confirmed payments.')} value={formatMoney(tt?.feesUsd ?? 0)} />
        <KpiCard label={t('Available to company')} explanation={t('What actually remains after fees: received value − provider fees − network fees.')} value={formatMoney(tt?.netUsd ?? 0)} />
      </div>
      <Card>
        <CardHeader title={t('Crypto payments')} description={t('Entered manually for now. A TriBit connector will import these automatically once its API is available.')}
          actions={canWrite && <Button size="sm" onClick={() => setEditing('new')}><Plus className="size-4" />{t('Add crypto payment')}</Button>} />
        {list.isPending ? <div className="flex justify-center p-10"><Spinner /></div> : !list.data?.items.length ? (
          <EmptyState icon={<Bitcoin className="size-6" />} title={t('No crypto payments yet')} description={t('Record USDT, USDC, BTC or ETH payments with their exchange rate and fees.')} />
        ) : (
          <Table>
            <THead><tr><Th>{t('Date')}</Th><Th>{t('Asset')}</Th><Th>{t('Customer')}</Th><Th>{t('Status')}</Th><Th numeric>{t('Amount')}</Th><Th numeric>{t('Received')}</Th><Th numeric>{t('Fees')}</Th><Th numeric>{t('Available')}</Th><Th className="w-10" /></tr></THead>
            <TBody>
              {list.data.items.map((c) => (
                <Tr key={c.id}>
                  <Td className="whitespace-nowrap text-ink-muted">{formatDate(c.transactionAt)}</Td>
                  <Td><div className="font-medium">{c.assetCode}</div><div className="text-xs text-ink-subtle">{[c.network, c.provider].filter(Boolean).join(' · ')}</div></Td>
                  <Td className="text-ink-muted">{c.customerName ?? '—'}<div className="text-xs"><SourceBadge source={c.source} /></div></Td>
                  <Td><StatusBadge status={c.paymentStatus} /><div className="mt-0.5"><StatusBadge status={c.settlementStatus} /></div></Td>
                  <Td numeric>{Number(c.amountCrypto)} {c.assetCode}<div className="text-xs text-ink-subtle">@ ${Number(c.exchangeRate).toLocaleString("en-US", { maximumFractionDigits: 8 })}</div></Td>
                  <Td numeric>{formatMoney(c.grossValueUsd)}</Td>
                  <Td numeric className="text-ink-muted">{formatMoney(Number(c.providerFeeUsd) + Number(c.networkFeeUsd))}</Td>
                  <Td numeric className="font-medium">{formatMoney(c.netAmountUsd)}</Td>
                  <Td>{canWrite && <RowMenu items={[{ label: t('Edit'), onSelect: () => setEditing(c) }, { label: t('Delete'), danger: true, onSelect: () => { del.reset(); setDeleting(c); } }]} />}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
      <CryptoDialog tx={editing} onClose={() => setEditing(null)} />
      <ConfirmDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)} title={t('Delete crypto payment?')}
        description={t('The linked income record is deleted too. Both stay in the audit history.')} loading={del.isPending} error={formError(del.error)}
        onConfirm={() => del.mutate(deleting!.id, { onSuccess: () => setDeleting(null) })} />
    </>
  );
}

function CryptoDialog({ tx, onClose }: { tx: CryptoTx | null | 'new'; onClose: () => void }) {
  const { data: ref_ } = useReference();
  const open = tx !== null;
  const existing = tx && tx !== 'new' ? tx : null;
  const blank = {
    transactionAt: todayISO(), assetCode: 'USDT', network: '', amountCrypto: '', exchangeRate: '', networkFeeCrypto: '0', providerFeeUsd: '0',
    provider: 'TriBit', walletAddress: '', txHash: '', customerId: '', productId: '', accountId: '', paymentStatus: 'confirmed',
    settlementStatus: 'unsettled', notes: '', recordAsIncome: true as boolean,
  };
  const f = useFormState(blank);
  useEffect(() => {
    if (!open) return;
    f.setValues(existing ? {
      transactionAt: existing.transactionAt.slice(0, 10), assetCode: existing.assetCode, network: existing.network ?? '', amountCrypto: String(Number(existing.amountCrypto)),
      exchangeRate: String(Number(existing.exchangeRate)), networkFeeCrypto: String(Number(existing.networkFeeCrypto)), providerFeeUsd: String(Number(existing.providerFeeUsd)),
      provider: existing.provider ?? '', walletAddress: existing.walletAddress ?? '', txHash: existing.txHash ?? '', customerId: existing.customerId ?? '',
      productId: existing.productId ?? '', accountId: existing.accountId ?? '', paymentStatus: existing.paymentStatus, settlementStatus: existing.settlementStatus,
      notes: existing.notes ?? '', recordAsIncome: true,
    } : blank);
    save.reset();
  }, [open, existing?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useFinanceMutation((v: typeof f.values) => (existing ? api.put(`/crypto/${existing.id}`, clean(v)) : api.post('/crypto', clean(v))));
  const errors = fieldErrors(save.error);
  const v = f.values;
  const gross = Number(v.amountCrypto) * Number(v.exchangeRate);
  const netFee = Number(v.networkFeeCrypto) * Number(v.exchangeRate);
  const net = gross - Number(v.providerFeeUsd || 0) - netFee;
  const valid = Number.isFinite(gross) && gross > 0;
  const wallets = (ref_?.accounts ?? []).filter((a) => a.currency === v.assetCode);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} size="lg" title={existing ? t('Edit crypto payment') : t('Add crypto payment')}
      description={t('Keeps the original crypto amount and the rate at payment time, and separates fees from what the company actually receives.')}
      footer={<><Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button><Button loading={save.isPending} onClick={() => save.mutate(v, { onSuccess: onClose })}>{t('Save')}</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        {formError(save.error) && <div className="sm:col-span-2"><Alert>{formError(save.error)}</Alert></div>}
        <Field label={t('Date')} required error={errors.transactionAt}>{(p) => <Input {...p} type="date" {...f.bind('transactionAt')} />}</Field>
        <CurrencyField ref_={ref_} kinds={['crypto']} label={t('Asset')} value={v.assetCode} onChange={(c) => f.setValues({ ...v, assetCode: c, accountId: '' })} error={errors.assetCode} />
        <Field label={t('Amount received (crypto)')} required error={errors.amountCrypto}>{(p) => <Input {...p} inputMode="decimal" {...f.bind('amountCrypto')} />}</Field>
        <Field label={t('Rate: USD per 1 {0}', { 0: v.assetCode })} required error={errors.exchangeRate} tip={t('Market rate at the moment the payment arrived. Stored permanently with the payment.')}>
          {(p) => <Input {...p} inputMode="decimal" {...f.bind('exchangeRate')} />}
        </Field>
        <Field label={t('Network fee ({0})', { 0: v.assetCode })} error={errors.networkFeeCrypto} tip={t('Blockchain fee paid in the asset.')}>{(p) => <Input {...p} inputMode="decimal" {...f.bind('networkFeeCrypto')} />}</Field>
        <Field label={t('Provider fee (USD)')} error={errors.providerFeeUsd} tip={t('Fee charged by the payment provider (e.g. TriBit).')}>{(p) => <Input {...p} inputMode="decimal" {...f.bind('providerFeeUsd')} />}</Field>

        <div className="rounded-lg bg-surface-muted px-4 py-3 text-[13px] sm:col-span-2">
          <div className="grid grid-cols-2 gap-y-1 sm:grid-cols-4">
            <span className="text-ink-subtle">{t('Received value')}</span><span className="text-right font-medium tabular sm:text-left">{valid ? formatMoney(gross) : '—'}</span>
            <span className="text-ink-subtle">{t('− Fees')}</span><span className="text-right tabular sm:text-left">{valid ? formatMoney(netFee + Number(v.providerFeeUsd || 0)) : '—'}</span>
            <span className="flex items-center gap-1 font-medium">{t('Available to company')}<InfoTip>{t('Received value minus provider and network fees.')}</InfoTip></span>
            <span className={`text-right font-semibold tabular sm:text-left ${valid && net < 0 ? 'text-negative' : ''}`}>{valid ? formatMoney(net) : '—'}</span>
          </div>
        </div>

        <Field label={t('Payment status')} error={errors.paymentStatus} tip={t('Only \'Confirmed\' payments become income.')}>
          {(p) => <Select {...p} {...f.bind('paymentStatus')}>{CRYPTO_PAYMENT_STATUSES.map((s) => <option key={s} value={s}>{enumLabel(s)}</option>)}</Select>}
        </Field>
        <Field label={t('Settlement status')} error={errors.settlementStatus} tip={t('Whether the provider has paid the funds out to you.')}>
          {(p) => <Select {...p} {...f.bind('settlementStatus')}>{SETTLEMENT_STATUSES.map((s) => <option key={s} value={s}>{enumLabel(s)}</option>)}</Select>}
        </Field>
        <Field label={t('Network')} error={errors.network}>{(p) => <Input {...p} placeholder={t('TRON, Ethereum…')} {...f.bind('network')} />}</Field>
        <Field label={t('Payment provider')} error={errors.provider}>{(p) => <Input {...p} {...f.bind('provider')} />}</Field>
        <SimpleSelect label={t('Customer')} value={v.customerId} onChange={(x) => f.set('customerId', x)} options={ref_?.customers ?? []} error={errors.customerId} />
        <SimpleSelect label={t('Product')} value={v.productId} onChange={(x) => f.set('productId', x)} options={ref_?.products ?? []} error={errors.productId} />
        <SimpleSelect label={t('Wallet account')} value={v.accountId} onChange={(x) => f.set('accountId', x)} error={errors.accountId}
          options={wallets.map((w) => ({ id: w.id, name: w.name }))} placeholder={wallets.length ? '—' : t('No {0} accounts', { 0: v.assetCode })} />
        <Field label={t('Wallet address')} error={errors.walletAddress}>{(p) => <Input {...p} {...f.bind('walletAddress')} />}</Field>
        <Field label={t('Transaction hash')} className="sm:col-span-2" error={errors.txHash}>{(p) => <Input {...p} className="font-mono text-xs" {...f.bind('txHash')} />}</Field>
        {!existing && (
          <label className="flex items-center gap-2 text-[13px] sm:col-span-2">
            <input type="checkbox" checked={v.recordAsIncome} onChange={(e) => f.set('recordAsIncome', e.target.checked)} className="size-4 accent-brand-600" />
            {t('Also record as income when confirmed (recommended)')}
          </label>
        )}
        <Field label={t('Notes')} className="sm:col-span-2">{(p) => <Textarea {...p} rows={2} {...f.bind('notes')} />}</Field>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- Rates
function RatesTab() {
  const rates = useRates();
  const { data: ref_ } = useReference();
  const canWrite = useCanWrite();
  const f = useFormState({ baseCode: 'EUR', rateDate: todayISO(), rate: '' });
  const add = useFinanceMutation((v: typeof f.values) => api.post('/exchange-rates', v));
  const del = useFinanceMutation((id: string) => api.delete(`/exchange-rates/${id}`));
  const errors = fieldErrors(add.error);
  const nonUsd = (ref_?.assets ?? []).filter((a) => a.code !== 'USD' && a.isActive);
  return (
    <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
      {canWrite && (
        <Card className="h-fit">
          <CardHeader title={t('Add rate')} description={t('How many US dollars one unit is worth on a date. Used when a transaction doesn\'t specify its own rate.')} />
          <form className="space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); add.mutate(f.values, { onSuccess: () => f.set('rate', '') }); }}>
            {formError(add.error) && <Alert>{formError(add.error)}</Alert>}
            <Field label={t('Currency / asset')} error={errors.baseCode}>
              {(p) => <Select {...p} {...f.bind('baseCode')}>{nonUsd.map((a) => <option key={a.id} value={a.code}>{a.code} — {a.name}</option>)}</Select>}
            </Field>
            <Field label={t('Date')} error={errors.rateDate}>{(p) => <Input {...p} type="date" {...f.bind('rateDate')} />}</Field>
            <Field label={t('USD per 1 {0}', { 0: f.values.baseCode })} error={errors.rate}>{(p) => <Input {...p} inputMode="decimal" placeholder={t('e.g. 1.08')} {...f.bind('rate')} />}</Field>
            <Button type="submit" loading={add.isPending} className="w-full">{t('Save rate')}</Button>
          </form>
        </Card>
      )}
      <Card>
        <CardHeader title={t('Rate history')} />
        {rates.isPending ? <div className="flex justify-center p-10"><Spinner /></div> : !rates.data?.length ? (
          <EmptyState title={t('No exchange rates yet')} description={t('Add rates for EUR, USDT, BTC and other currencies you use.')} />
        ) : (
          <Table>
            <THead><tr><Th>{t('Date')}</Th><Th>{t('Currency')}</Th><Th numeric>{t('USD per unit')}</Th><Th className="w-10" /></tr></THead>
            <TBody>
              {rates.data.map((r) => (
                <Tr key={r.id}>
                  <Td className="text-ink-muted">{formatDate(r.rateDate)}</Td>
                  <Td className="font-medium">{r.baseCode}</Td>
                  <Td numeric>{Number(r.rate).toLocaleString(intlLocale, { maximumFractionDigits: 8 })}</Td>
                  <Td>{canWrite && <RowMenu items={[{ label: t('Delete'), danger: true, onSelect: () => del.mutate(r.id) }]} />}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
