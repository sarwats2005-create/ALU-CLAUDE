'use client';
// The talk history. It lives in this browser only (localStorage), so every user keeps their own chats and
// nothing about the talk is written to the database.

export type Turn = {
  role: 'user' | 'assistant';
  text: string;
  ai?: boolean;
  sources?: string[];
  /** When the answer was made (epoch ms). */
  at: number;
  /** When the numbers in the answer were read (epoch ms) — assistant turns only. */
  asOf?: number;
};

export type Session = {
  id: string;
  title: string;
  turns: Turn[];
  /** Last activity (epoch ms). */
  at: number;
};

const KEY = 'alu.assistant.sessions.v1';
const MAX = 30;

const isTurn = (v: unknown): v is Turn => {
  const t = v as Turn;
  return !!t && (t.role === 'user' || t.role === 'assistant') && typeof t.text === 'string' && typeof t.at === 'number';
};

export function loadSessions(): Session[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as unknown;
    if (!Array.isArray(list)) return [];
    return list
      .filter((s): s is Session => !!s && typeof (s as Session).id === 'string' && Array.isArray((s as Session).turns))
      .map((s) => ({
        id: s.id,
        title: typeof s.title === 'string' ? s.title : '',
        at: typeof s.at === 'number' ? s.at : Date.now(),
        turns: s.turns.filter(isTurn).slice(-60),
      }))
      .filter((s) => s.turns.length > 0)
      .sort((a, b) => b.at - a.at)
      .slice(0, MAX);
  } catch {
    return [];
  }
}

export function saveSessions(list: Session[]) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
  } catch {
    /* storage full or blocked — the talk still works, it is just not kept */
  }
}

export const newSessionId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export const sessionTitle = (turns: Turn[]) => (turns.find((t) => t.role === 'user')?.text ?? '').slice(0, 80);
