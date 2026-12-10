'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import Image from 'next/image';
import {
  Check,
  Clock,
  Copy,
  FileText,
  History,
  Plus,
  Receipt,
  Send,
  Trash2,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { useApp } from '@/lib/client/app-context';
import { api } from '@/lib/client/api';
import { cx } from '@/lib/cx';
import { loadSessions, newSessionId, saveSessions, sessionTitle, type Session, type Turn } from '@/lib/client/assistant-store';

type Reply = { text: string; sources: string[]; ai: boolean; asOf: number };
type Props = { tall?: boolean };

const SUGGESTIONS = [
  { key: 'asst.s1', icon: FileText },
  { key: 'asst.s2', icon: Wallet },
  { key: 'asst.s3', icon: TrendingUp },
  { key: 'asst.s4', icon: Receipt },
] as const;

/**
 * The chat with Hawrê. Used twice: in the floating bubble (short) and on its own page (tall, with the chat
 * list beside it). Answers come from /api/assistant; this component keeps the talk and its history.
 */
export function AssistantChat({ tall }: Props) {
  const { t, lang } = useApp();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [showList, setShowList] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  // The open chat id, available at once: a send adds the question and then the answer, and both must land
  // in the same chat even before React re-renders.
  const activeRef = useRef<string | null>(null);

  useEffect(() => {
    setSessions(loadSessions());
  }, []);

  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [turns, busy]);

  /** Save the turns into the open chat, or start a new chat when there is none. */
  function commit(next: Turn[]) {
    setTurns(next);
    const id = activeRef.current ?? newSessionId();
    if (!activeRef.current) {
      activeRef.current = id;
      setActiveId(id);
    }
    setSessions((prev) => {
      const rest = prev.filter((s) => s.id !== id);
      const done: Session = { id, title: sessionTitle(next), turns: next, at: Date.now() };
      const all = [done, ...rest];
      saveSessions(all);
      return all;
    });
  }

  async function send(text: string) {
    const question = text.trim();
    if (!question || busy) return;
    const history = turns.map((m) => ({ role: m.role, text: m.text })).slice(-6);
    const withUser: Turn[] = [...turns, { role: 'user', text: question, at: Date.now() }];
    commit(withUser);
    setQ('');
    setBusy(true);
    const res = await api<Reply>('/api/assistant', { method: 'POST', body: { question, history }, quiet: true });
    setBusy(false);
    if (!res.ok) {
      commit([...withUser, { role: 'assistant', text: res.error || t('asst.error'), ai: false, at: Date.now() }]);
      return;
    }
    commit([
      ...withUser,
      {
        role: 'assistant',
        text: res.data.text,
        ai: res.data.ai,
        sources: res.data.sources,
        at: Date.now(),
        asOf: res.data.asOf,
      },
    ]);
  }

  function startNew() {
    activeRef.current = null;
    setActiveId(null);
    setTurns([]);
    setQ('');
    setShowList(false);
  }

  function openChat(s: Session) {
    activeRef.current = s.id;
    setActiveId(s.id);
    setTurns(s.turns);
    setShowList(false);
  }

  function deleteChat(id: string) {
    setSessions((prev) => {
      const all = prev.filter((s) => s.id !== id);
      saveSessions(all);
      return all;
    });
    if (id === activeRef.current) {
      activeRef.current = null;
      setActiveId(null);
      setTurns([]);
    }
  }

  const time = (at: number) =>
    new Date(at).toLocaleTimeString(lang === 'ku' ? 'ku' : 'en-GB', { hour: '2-digit', minute: '2-digit' });

  return (
    <div className={cx('min-h-0', tall ? 'lg:grid lg:grid-cols-[210px_1fr] lg:gap-4' : '')}>
      {tall ? (
        <aside className="hidden min-h-0 lg:flex lg:flex-col">
          <ChatList
            sessions={sessions}
            activeId={activeId}
            onOpen={openChat}
            onDelete={deleteChat}
            onNew={startNew}
            time={time}
          />
        </aside>
      ) : null}

      <div
        className={cx(
          'flex min-h-0 flex-col gap-2.5',
          tall
            ? 'h-[min(66dvh,520px)] min-h-[280px] lg:h-[calc(100dvh-19rem)] lg:min-h-[340px]'
            : 'h-[min(56dvh,440px)] min-h-[260px]',
        )}
      >
        {/* Who is talking, and the two tools: a new chat, and the chat list. */}
        <div className="flex items-center gap-2">
          <Avatar size={32} />
          <div className="min-w-0">
            <p className="truncate text-meta font-extrabold leading-tight text-ink">{t('asst.name')}</p>
            <p className="flex items-center gap-1.5 truncate text-caption text-muted">
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true" />
              {t('asst.live')}
            </p>
          </div>
          <div className="ms-auto flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setShowList((v) => !v)}
              aria-expanded={showList}
              aria-label={t('asst.history')}
              className={cx(
                'inline-flex h-8 items-center gap-1.5 rounded-pill border border-line-soft px-2.5 text-caption font-semibold text-ink motion-safe:transition-colors hover:bg-tint',
                tall && 'lg:hidden',
              )}
            >
              <History className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{t('asst.history')}</span>
            </button>
            <button
              type="button"
              onClick={startNew}
              aria-label={t('asst.clear')}
              className="inline-flex h-8 items-center gap-1 rounded-pill bg-brand px-2.5 text-caption font-semibold text-on-brand motion-safe:transition-transform hover:scale-[1.02]"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{t('asst.clear')}</span>
            </button>
          </div>
        </div>

        {showList ? (
          <div
            className={cx(
              'max-h-44 min-h-0 overflow-y-auto rounded-[12px] border border-line-soft bg-surface-solid p-1',
              tall && 'lg:hidden',
            )}
          >
            <ChatList
              sessions={sessions}
              activeId={activeId}
              onOpen={openChat}
              onDelete={deleteChat}
              onNew={startNew}
              time={time}
              bare
            />
          </div>
        ) : null}

        <div
          ref={list}
          className="scroll-thin flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pe-1"
          aria-live="polite"
        >
          {turns.length === 0 && !busy ? (
            <div className="m-auto flex w-full max-w-[420px] flex-col items-center gap-2 rounded-[16px] border border-line-soft bg-surface-solid p-3 text-center shadow-sm sm:p-4">
              <Image
                src="/assistant/hawre-hero.webp"
                alt=""
                width={160}
                height={129}
                className="h-16 w-auto object-contain sm:h-20"
                priority
              />
              <div>
                <p className="text-lead font-extrabold leading-tight text-ink">{t('asst.heroTitle')}</p>
                <p className="mt-0.5 text-caption text-muted">{t('asst.heroText')}</p>
              </div>
              <div className="grid w-full grid-cols-1 gap-1.5 sm:grid-cols-2">
                {SUGGESTIONS.map(({ key, icon: Icon }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => void send(t(key))}
                    className="group flex items-center gap-2 rounded-[10px] border border-line-soft bg-surface px-2 py-1.5 text-start text-caption font-semibold text-ink motion-safe:transition-colors hover:border-brand/30 hover:bg-tint"
                  >
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-tint text-brand-ink">
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                    <span className="bidi min-w-0 leading-snug">{t(key)}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {turns.map((m, i) => (
            <Bubble
              key={`${m.at}-${i}`}
              from={m.role}
              at={m.at}
              asOf={m.asOf}
              time={time}
              offline={m.role === 'assistant' && m.ai === false}
              sources={m.sources}
            >
              {m.text}
            </Bubble>
          ))}

          {busy ? <Typing /> : null}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send(q);
          }}
          className="rounded-[14px] border border-line-soft bg-surface-solid p-1.5 shadow-sm focus-within:border-brand/40 focus-within:ring-2 focus-within:ring-brand/15"
        >
          <textarea
            rows={1}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void send(q);
              }
            }}
            placeholder={t('asst.placeholder')}
            aria-label={t('asst.placeholder')}
            className="bidi max-h-24 min-h-[36px] w-full resize-none bg-transparent px-2 py-1.5 text-meta text-ink placeholder:text-muted focus:outline-none"
          />
          <div className="flex items-center gap-2 px-0.5">
            <span className="hidden truncate text-caption text-muted sm:inline">{t('asst.enterHint')}</span>
            <button
              type="submit"
              disabled={!q.trim() || busy}
              aria-label={t('asst.send')}
              className="ms-auto inline-flex h-8 items-center gap-1.5 rounded-pill bg-brand px-3 text-caption font-bold text-on-brand motion-safe:transition-transform hover:scale-[1.02] disabled:opacity-45"
            >
              {t('asst.send')}
              <Send className="h-3.5 w-3.5 rtl:-scale-x-100" aria-hidden="true" />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function ChatList({
  sessions,
  activeId,
  onOpen,
  onDelete,
  onNew,
  time,
  bare,
}: {
  sessions: Session[];
  activeId: string | null;
  onOpen: (s: Session) => void;
  onDelete: (id: string) => void;
  onNew: () => void;
  time: (at: number) => string;
  bare?: boolean;
}) {
  const { t } = useApp();
  return (
    <div className={cx('flex min-h-0 flex-1 flex-col', !bare && 'rounded-[14px] border border-line-soft bg-surface-solid p-1.5')}>
      <div className="flex items-center justify-between gap-2 px-1 pb-1 pt-0.5">
        <p className="text-caption font-extrabold uppercase tracking-wide text-muted">{t('asst.history')}</p>
        <button
          type="button"
          onClick={onNew}
          aria-label={t('asst.clear')}
          className="inline-flex h-6 w-6 items-center justify-center rounded-full text-muted hover:bg-tint hover:text-brand-ink"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      <div className="scroll-thin min-h-0 flex-1 space-y-0.5 overflow-y-auto">
        {sessions.length === 0 ? <p className="px-2 py-5 text-center text-caption text-muted">{t('asst.noHistory')}</p> : null}
        {sessions.map((s) => (
          <div
            key={s.id}
            className={cx(
              'group flex items-start gap-0.5 rounded-[10px] px-0.5',
              s.id === activeId ? 'bg-tint' : 'hover:bg-surface-2',
            )}
          >
            <button type="button" onClick={() => onOpen(s)} className="min-w-0 flex-1 px-1.5 py-1.5 text-start">
              <span className="bidi line-clamp-2 block text-caption font-semibold leading-snug text-ink">
                {s.title || t('asst.clear')}
              </span>
              <span className="mt-0.5 block text-caption text-muted">
                {time(s.at)} · {t('asst.messages', { n: s.turns.length })}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onDelete(s.id)}
              aria-label={t('asst.deleteChat')}
              title={t('asst.deleteChat')}
              className="mt-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted hover:bg-danger-tint hover:text-danger-ink"
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
      <p className="flex items-center gap-1 px-1.5 pb-0.5 pt-1.5 text-caption text-muted">
        <Clock className="h-2.5 w-2.5" aria-hidden="true" />
        {t('asst.savedHere')}
      </p>
    </div>
  );
}

function Avatar({ size = 28 }: { size?: number }) {
  const { t } = useApp();
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-white ring-1 ring-line-soft"
      style={{ width: size, height: size }}
    >
      <Image src="/assistant/hawre-face.png" alt={t('asst.name')} width={size * 2} height={size * 2} className="h-full w-full object-cover" />
    </span>
  );
}

function Bubble({
  from,
  children,
  sources,
  offline,
  at,
  asOf,
  time,
}: {
  from: 'user' | 'assistant';
  children: ReactNode;
  sources?: string[];
  offline?: boolean;
  at: number;
  asOf?: number;
  time: (at: number) => string;
}) {
  const { t } = useApp();
  if (from === 'user') {
    return (
      <div className="ms-auto flex max-w-[85%] flex-col items-end gap-0.5">
        <div className="bidi whitespace-pre-wrap rounded-[14px] rounded-ee-[4px] bg-gradient-to-br from-brand to-brand-strong px-3 py-1.5 text-meta text-on-brand shadow-sm">
          {children}
        </div>
        <span className="pe-1 text-caption text-muted">{time(at)}</span>
      </div>
    );
  }
  return (
    <div className="group flex max-w-[94%] gap-2">
      <span className="mt-0.5">
        <Avatar size={26} />
      </span>
      <div className="min-w-0">
        <div className="bidi whitespace-pre-wrap rounded-[14px] rounded-es-[4px] border border-line-soft bg-surface-solid px-3 py-2 text-meta text-ink shadow-sm">
          {children}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 px-1 text-caption text-muted">
          <span>{time(at)}</span>
          {asOf ? <span>· {t('asst.updated', { time: time(asOf) })}</span> : null}
          {sources?.length ? <span className="truncate">· {t('asst.sources', { list: sources.join(' · ') })}</span> : null}
          <CopyButton text={typeof children === 'string' ? children : ''} />
        </div>
        {offline ? <p className="px-1 text-caption text-muted">{t('asst.offline')}</p> : null}
      </div>
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const { t } = useApp();
  const [done, setDone] = useState(false);
  if (!text) return null;
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          window.setTimeout(() => setDone(false), 1500);
        } catch {
          /* the browser said no — nothing to do */
        }
      }}
      className="inline-flex items-center gap-0.5 rounded-full px-1 py-0 font-semibold text-muted hover:bg-tint hover:text-brand-ink"
    >
      {done ? <Check className="h-2.5 w-2.5" aria-hidden="true" /> : <Copy className="h-2.5 w-2.5" aria-hidden="true" />}
      {done ? t('asst.copied') : t('asst.copy')}
    </button>
  );
}

function Typing() {
  const { t } = useApp();
  return (
    <div className="flex max-w-[94%] gap-2" role="status">
      <span className="mt-0.5">
        <Avatar size={26} />
      </span>
      <div className="flex items-center gap-1.5 rounded-[14px] rounded-es-[4px] border border-line-soft bg-surface-solid px-3 py-2 shadow-sm">
        <span className="flex items-center gap-1" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="h-1 w-1 rounded-full bg-brand motion-safe:animate-bounce"
              style={{ animationDelay: `${i * 140}ms` }}
            />
          ))}
        </span>
        <span className="text-caption text-muted">{t('asst.thinking')}</span>
      </div>
    </div>
  );
}
