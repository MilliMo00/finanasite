import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ArrowUp, RotateCcw, Sparkles, Square } from 'lucide-react';
import { Alert, Button, Card, PageHeader, PageLoader, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { t, tServer } from '@/lib/i18n';

interface Msg { role: 'user' | 'assistant'; content: string; error?: boolean }
const STORE = 'metra.assistant.chat';

const SUGGESTIONS = [
  t('Should we hire another technician? How much can we pay so we stay profitable?'),
  t('What net profit will we have at $10k MRR with the current costs?'),
  t('Where does the money go and what can we cut?'),
  t('How much does AI in CRM earn us, and is the markup right?'),
];

/** Read the server-sent events of /api/assistant/chat and feed text chunks to `onText`. */
async function ask(messages: Msg[], onText: (s: string) => void, signal: AbortSignal) {
  const res = await fetch('/api/assistant/chat', {
    method: 'POST', credentials: 'same-origin', signal,
    headers: { 'content-type': 'application/json', 'x-requested-with': 'metra' },
    body: JSON.stringify({ messages: messages.map(({ role, content }) => ({ role, content })) }),
  });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => null);
    throw new Error(data?.error?.message ?? res.statusText);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const line = buf.slice(0, i).replace(/^data: /, '');
      buf = buf.slice(i + 2);
      if (!line) continue;
      const ev = JSON.parse(line) as { text?: string; error?: string; done?: boolean };
      if (ev.error) throw new Error(ev.error);
      if (ev.text) onText(ev.text);
    }
  }
}

export function AssistantPage() {
  const status = useQuery({ queryKey: ['assistant-status'], queryFn: () => api.get<{ enabled: boolean; model: string }>('/assistant/status') });
  const [msgs, setMsgs] = useState<Msg[]>(() => { try { return JSON.parse(localStorage.getItem(STORE) ?? '[]'); } catch { return []; } });
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => { localStorage.setItem(STORE, JSON.stringify(msgs.filter((m) => !m.error).slice(-40))); }, [msgs]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [msgs]);

  const send = async (text: string) => {
    const q = text.trim();
    if (!q || busy) return;
    const history = [...msgs.filter((m) => !m.error), { role: 'user' as const, content: q }];
    setMsgs([...history, { role: 'assistant', content: '' }]);
    setInput('');
    setBusy(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      await ask(history, (chunk) => setMsgs((m) => {
        const last = m.at(-1)!;
        return [...m.slice(0, -1), { ...last, content: last.content + chunk }];
      }), ctrl.signal);
    } catch (e) {
      if (!ctrl.signal.aborted) {
        setMsgs((m) => [...m.slice(0, -1), { role: 'assistant', content: e instanceof Error ? tServer(e.message) : t('The assistant could not answer.'), error: true }]);
      }
    } finally {
      // Stopped before any text arrived: drop the empty answer.
      setMsgs((m) => (m.at(-1)?.role === 'assistant' && !m.at(-1)!.content ? m.slice(0, -1) : m));
      setBusy(false);
      abortRef.current = null;
    }
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(input); }
  };

  if (status.isPending) return <PageLoader />;
  return (
    <>
      <PageHeader title={t('AI assistant')}
        description={t('Ask about your numbers: it sees the financial table, AI and rent earnings, users, accounts, team, recurring costs and the forecast, and answers from them.')}
        actions={msgs.length > 0 && <Button variant="secondary" disabled={busy} onClick={() => setMsgs([])}><RotateCcw className="size-4" />{t('New chat')}</Button>} />
      {!status.data?.enabled ? (
        <Alert tone="warning">{t('The assistant is not set up yet: the Claude API key has to be added on the server.')}</Alert>
      ) : (
        <Card className="flex min-h-[60vh] flex-col">
          <div className="flex-1 space-y-5 overflow-y-auto p-5">
            {!msgs.length && (
              <div className="mx-auto max-w-2xl py-8 text-center">
                <Sparkles className="mx-auto size-8 text-brand-600" />
                <h2 className="mt-3 text-[17px] font-semibold">{t('Ask anything about the business')}</h2>
                <p className="mt-1 text-[13.5px] text-ink-subtle">{t('Answers are based on the data in the hub today. Each question costs a few cents of Claude API usage.')}</p>
                <div className="mt-5 grid gap-2 sm:grid-cols-2">
                  {SUGGESTIONS.map((s) => (
                    <button key={s} onClick={() => send(s)} className="rounded-lg border border-border px-3 py-2.5 text-left text-[13px] text-ink-muted transition-colors hover:border-brand-500/40 hover:bg-brand-50 hover:text-ink">{s}</button>
                  ))}
                </div>
              </div>
            )}
            {msgs.map((m, i) => (
              <div key={i} className={cn('flex', m.role === 'user' && 'justify-end')}>
                {m.role === 'user' ? (
                  <div className="max-w-[80%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-brand-600 px-4 py-2.5 text-[14px] text-white">{m.content}</div>
                ) : m.error ? (
                  <div className="max-w-[85%]"><Alert>{m.content}</Alert></div>
                ) : (
                  <div className="prose-chat min-w-0 max-w-[92%] text-[14px] leading-relaxed text-ink">
                    {m.content ? <Markdown remarkPlugins={[remarkGfm]}>{m.content}</Markdown>
                      : <span className="inline-flex items-center gap-2 text-ink-subtle"><Sparkles className="size-4 animate-pulse" />{t('Looking at the numbers…')}</span>}
                  </div>
                )}
              </div>
            ))}
            <div ref={endRef} />
          </div>
          <div className="border-t border-border p-3">
            <div className="flex items-end gap-2">
              <Textarea rows={2} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={onKey} className="min-h-[44px] flex-1 resize-none"
                placeholder={t('e.g. Can we afford a second technician at $400 a month?')} aria-label={t('Your question')} />
              {busy
                ? <Button variant="secondary" onClick={() => abortRef.current?.abort()} aria-label={t('Stop')}><Square className="size-4" /></Button>
                : <Button onClick={() => send(input)} disabled={!input.trim()} aria-label={t('Send')}><ArrowUp className="size-4" /></Button>}
            </div>
            <p className="mt-1.5 px-1 text-[11.5px] text-ink-faint">{t('Enter to send, Shift+Enter for a new line. The assistant only reads data; it never changes records.')}</p>
          </div>
        </Card>
      )}
    </>
  );
}
