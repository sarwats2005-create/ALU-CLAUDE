import { route, body } from '@/lib/server/api';
import { askAssistant, type ChatTurn } from '@/lib/server/assistant';
import { AppError } from '@/lib/server/errors';

/**
 * One question to the assistant. Any signed-in user may ask. The answer comes from the app text (About
 * rules, live settings) and the read-only numbers the user's permissions allow — never from guesswork.
 */
export const POST = route({}, async ({ req, user, lang }) => {
  const b = await body<{ question?: unknown; history?: unknown }>(req);
  const question = typeof b.question === 'string' ? b.question.trim().slice(0, 500) : '';
  if (question.length < 2) throw new AppError(400, 'asst.askFirst');

  const history: ChatTurn[] = Array.isArray(b.history)
    ? b.history
        .slice(-6)
        .map((m) => {
          const t = m as { role?: unknown; text?: unknown };
          return {
            role: t.role === 'assistant' ? ('assistant' as const) : ('user' as const),
            text: typeof t.text === 'string' ? t.text.slice(0, 800) : '',
          };
        })
        .filter((m) => m.text.length > 0)
    : [];

  return askAssistant({ question, history, lang, user });
});
