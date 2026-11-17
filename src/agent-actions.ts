// Things an agent's tool asks the app itself to do: show a page, start the focus timer. The parts of the app that can
// do them register here; a tool gets back an empty text when it was done, or the reason it could not be.
import type { Page } from './model';

export type AppAction = { type: 'open'; page: Page; project?: string; note?: string; event?: { id: string; date: string } } | { type: 'focus'; minutes: number; projectId: string };
/** Returns undefined when the action is not this handler's, an empty text when done, otherwise why it failed. */
type Handler = (action: AppAction) => string | undefined;
const handlers = new Set<Handler>();
export function onAgentAction(handler: Handler) { handlers.add(handler); return () => { handlers.delete(handler); }; }
export function runAgentAction(action: AppAction): string {
  for (const handler of handlers) { const answer = handler(action); if (answer !== undefined) return answer; }
  return 'Cette action n’est pas disponible ici.';
}
