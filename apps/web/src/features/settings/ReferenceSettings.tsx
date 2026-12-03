import { useState } from 'react';
import { Archive, ArchiveRestore, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react';
import { ASSET_KINDS } from '@metra/shared';
import { Alert, Badge, Button, Card, CardHeader, Dialog, Field, Input, Select, Table, TBody, Td, Th, THead, Tr } from '@/components/ui';
import { api } from '@/lib/api';
import { fieldErrors, formError } from '@/lib/form';
import { useFinanceMutation, useReference, type Category } from '@/features/finance/api';
import { t, enumLabel } from '@/lib/i18n';

const iconBtn = 'rounded-md p-1 text-ink-faint hover:bg-surface-muted hover:text-ink';

/** Name editor used for create/rename of categories, departments and vendors. */
function NameDialog({ state, onClose }: {
  state: { title: string; initial: string; save: (name: string) => Promise<unknown> } | null;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const m = useFinanceMutation((n: string) => state!.save(n));
  const open = !!state;
  const [lastState, setLastState] = useState(state);
  if (state !== lastState) { setLastState(state); setName(state?.initial ?? ''); m.reset(); }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title={state?.title ?? ''} size="sm"
      footer={<><Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button><Button loading={m.isPending} onClick={() => m.mutate(name, { onSuccess: onClose })}>{t('Save')}</Button></>}>
      <form onSubmit={(e) => { e.preventDefault(); m.mutate(name, { onSuccess: onClose }); }} className="space-y-3">
        {formError(m.error) && !fieldErrors(m.error).name && <Alert>{formError(m.error)}</Alert>}
        <Field label={t('Name')} error={fieldErrors(m.error).name}>{(p) => <Input {...p} autoFocus value={name} onChange={(e) => setName(e.target.value)} />}</Field>
      </form>
    </Dialog>
  );
}

export function CategoriesSettings() {
  const { data: ref_ } = useReference();
  const [kind, setKind] = useState<'expense' | 'income'>('expense');
  const [dialog, setDialog] = useState<Parameters<typeof NameDialog>[0]['state']>(null);
  const [error, setError] = useState<string | null>(null);
  const update = useFinanceMutation((v: { c: Category; patch: Partial<Category> }) =>
    api.put(`/categories/${v.c.id}`, { name: v.c.name, color: v.c.color, isArchived: v.c.isArchived, ...v.patch }));
  const remove = useFinanceMutation((id: string) => api.delete(`/categories/${id}`));

  const cats = (ref_?.categories ?? []).filter((c) => c.kind === kind);
  const tops = cats.filter((c) => !c.parentId);
  const act = (p: Promise<unknown>) => { setError(null); p.catch((e) => setError(formError(e))); };

  const row = (c: Category, child = false) => (
    <div key={c.id} className={`group flex items-center gap-2 py-2 pr-3 ${child ? 'pl-10' : 'pl-4'} ${c.isArchived ? 'opacity-50' : ''}`}>
      {!child && <ChevronRight className="size-3.5 text-ink-faint" />}
      <span className={child ? 'text-[13px] text-ink-muted' : 'text-[13.5px] font-medium'}>{c.name}</span>
      {c.isArchived && <Badge>{t('Archived')}</Badge>}
      <div className="ml-auto flex gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        {!child && kind === 'expense' && (
          <button className={iconBtn} title={t('Add subcategory')} aria-label={t('Add subcategory to {0}', { 0: c.name })}
            onClick={() => setDialog({ title: t('New subcategory in {0}', { 0: c.name }), initial: '', save: (name) => api.post('/categories', { kind, name, parentId: c.id }) })}>
            <Plus className="size-3.5" />
          </button>
        )}
        <button className={iconBtn} title={t('Rename')} aria-label={t('Rename {0}', { 0: c.name })}
          onClick={() => setDialog({ title: t('Rename category'), initial: c.name, save: (name) => api.put(`/categories/${c.id}`, { name, color: c.color, isArchived: c.isArchived }) })}>
          <Pencil className="size-3.5" />
        </button>
        <button className={iconBtn} title={c.isArchived ? t('Restore') : t('Archive')} aria-label={c.isArchived ? t('Restore') : t('Archive')}
          onClick={() => act(update.mutateAsync({ c, patch: { isArchived: !c.isArchived } }))}>
          {c.isArchived ? <ArchiveRestore className="size-3.5" /> : <Archive className="size-3.5" />}
        </button>
        <button className={iconBtn} title={t('Delete')} aria-label={t('Delete {0}', { 0: c.name })} onClick={() => act(remove.mutateAsync(c.id))}>
          <Trash2 className="size-3.5" />
        </button>
      </div>
    </div>
  );

  return (
    <Card>
      <CardHeader title={t('Categories')} description={t('Archive categories you no longer use — past records keep them. Only unused categories can be deleted.')}
        actions={
          <>
            <Select className="h-8 w-32" value={kind} onChange={(e) => setKind(e.target.value as 'expense' | 'income')} aria-label={t('Category type')}>
              <option value="expense">{t('Expenses')}</option><option value="income">{t('Income')}</option>
            </Select>
            <Button size="sm" onClick={() => setDialog({ title: t('New {0} category', { 0: kind }), initial: '', save: (name) => api.post('/categories', { kind, name }) })}>
              <Plus className="size-4" />{t('Category')}
            </Button>
          </>
        } />
      {error && <div className="px-5 pt-4"><Alert>{error}</Alert></div>}
      <div className="divide-y divide-border">
        {tops.map((tt) => (
          <div key={tt.id}>
            {row(tt)}
            {cats.filter((c) => c.parentId === tt.id).map((c) => row(c, true))}
          </div>
        ))}
      </div>
      <NameDialog state={dialog} onClose={() => setDialog(null)} />
    </Card>
  );
}

export function DepartmentsVendorsSettings() {
  const { data: ref_ } = useReference();
  const [dialog, setDialog] = useState<Parameters<typeof NameDialog>[0]['state']>(null);
  const [error, setError] = useState<string | null>(null);
  const toggleDept = useFinanceMutation((d: { id: string; name: string; isArchived: boolean }) => api.put(`/departments/${d.id}`, { name: d.name, isArchived: !d.isArchived }));
  const delVendor = useFinanceMutation((id: string) => api.delete(`/vendors/${id}`));
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader title={t('Departments')} description={t('Used to group expenses and set budgets.')}
          actions={<Button size="sm" onClick={() => setDialog({ title: t('New department'), initial: '', save: (name) => api.post('/departments', { name }) })}><Plus className="size-4" />{t('Department')}</Button>} />
        <ul className="divide-y divide-border">
          {(ref_?.departments ?? []).map((d) => (
            <li key={d.id} className={`group flex items-center gap-2 px-5 py-2.5 ${d.isArchived ? 'opacity-50' : ''}`}>
              <span className="text-[13.5px]">{d.name}</span>{d.isArchived && <Badge>{t('Archived')}</Badge>}
              <div className="ml-auto flex gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                <button className={iconBtn} aria-label={t('Rename {0}', { 0: d.name })} onClick={() => setDialog({ title: t('Rename department'), initial: d.name, save: (name) => api.put(`/departments/${d.id}`, { name, isArchived: d.isArchived }) })}><Pencil className="size-3.5" /></button>
                <button className={iconBtn} aria-label={d.isArchived ? t('Restore') : t('Archive')} onClick={() => toggleDept.mutate(d)}>{d.isArchived ? <ArchiveRestore className="size-3.5" /> : <Archive className="size-3.5" />}</button>
              </div>
            </li>
          ))}
        </ul>
      </Card>
      <Card>
        <CardHeader title={t('Vendors')} description={t('Suppliers you pay. New vendors can also be added straight from the expense form.')}
          actions={<Button size="sm" onClick={() => setDialog({ title: t('New vendor'), initial: '', save: (name) => api.post('/vendors', { name }) })}><Plus className="size-4" />{t('Vendor')}</Button>} />
        {error && <div className="px-5 pt-4"><Alert>{error}</Alert></div>}
        {!ref_?.vendors.length ? <p className="px-5 py-8 text-center text-[13px] text-ink-subtle">{t('No vendors yet.')}</p> : (
          <ul className="divide-y divide-border">
            {ref_.vendors.map((v) => (
              <li key={v.id} className="group flex items-center gap-2 px-5 py-2.5">
                <span className="text-[13.5px]">{v.name}</span>
                <div className="ml-auto flex gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                  <button className={iconBtn} aria-label={t('Rename {0}', { 0: v.name })} onClick={() => setDialog({ title: t('Rename vendor'), initial: v.name, save: (name) => api.put(`/vendors/${v.id}`, { name }) })}><Pencil className="size-3.5" /></button>
                  <button className={iconBtn} aria-label={t('Delete {0}', { 0: v.name })} onClick={() => { setError(null); delVendor.mutateAsync(v.id).catch((e) => setError(formError(e))); }}><Trash2 className="size-3.5" /></button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <NameDialog state={dialog} onClose={() => setDialog(null)} />
    </div>
  );
}

export function CurrenciesSettings({ isAdmin }: { isAdmin: boolean }) {
  const { data: ref_ } = useReference();
  const [form, setForm] = useState({ code: '', name: '', kind: 'crypto', decimals: '8' });
  const add = useFinanceMutation(() => api.post('/assets', { ...form, decimals: Number(form.decimals) }));
  const toggle = useFinanceMutation((a: { id: string; name: string; kind: string; decimals: number; isActive: boolean }) =>
    api.put(`/assets/${a.id}`, { name: a.name, kind: a.kind, decimals: a.decimals, isActive: !a.isActive }));
  const errors = fieldErrors(add.error);
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
      <Card>
        <CardHeader title={t('Currencies & crypto assets')} description={t('USD is the reporting currency. Every record keeps its original currency and the rate used.')} />
        <Table>
          <THead><tr><Th>{t('Code')}</Th><Th>{t('Name')}</Th><Th>{t('Type')}</Th><Th numeric>{t('Decimals')}</Th><Th>{t('Status')}</Th></tr></THead>
          <TBody>
            {(ref_?.assets ?? []).map((a) => (
              <Tr key={a.id}>
                <Td className="font-medium">{a.code}</Td><Td>{a.name}</Td><Td><Badge tone={a.kind === 'crypto' ? 'brand' : 'neutral'}>{enumLabel(a.kind)}</Badge></Td>
                <Td numeric>{a.decimals}</Td>
                <Td>
                  {isAdmin && a.code !== 'USD' ? (
                    <button className="text-[13px] text-brand-700 hover:underline" onClick={() => toggle.mutate(a)}>{a.isActive ? t('Active · disable') : t('Disabled · enable')}</button>
                  ) : <Badge tone={a.isActive ? 'positive' : 'neutral'}>{a.code === 'USD' ? t('Reporting') : a.isActive ? t('Active') : t('Disabled')}</Badge>}
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      </Card>
      {isAdmin && (
        <Card className="h-fit">
          <CardHeader title={t('Add currency or asset')} />
          <form className="space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); add.mutate(undefined, { onSuccess: () => setForm({ code: '', name: '', kind: 'crypto', decimals: '8' }) }); }}>
            {formError(add.error) && <Alert>{formError(add.error)}</Alert>}
            <Field label={t('Code')} error={errors.code}>{(p) => <Input {...p} placeholder={t('e.g. SOL, TRY')} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />}</Field>
            <Field label={t('Name')} error={errors.name}>{(p) => <Input {...p} placeholder={t('e.g. Solana')} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
            <Field label={t('Type')}>{(p) => <Select {...p} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>{ASSET_KINDS.map((k) => <option key={k} value={k}>{enumLabel(k)}</option>)}</Select>}</Field>
            <Field label={t('Decimals')} error={errors.decimals}>{(p) => <Input {...p} inputMode="numeric" value={form.decimals} onChange={(e) => setForm({ ...form, decimals: e.target.value })} />}</Field>
            <Button type="submit" className="w-full" loading={add.isPending}>{t('Add')}</Button>
          </form>
        </Card>
      )}
    </div>
  );
}
