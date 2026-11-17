// Conversations in progress. The text being written lives here, outside the workspace: tokens repaint the
// open conversation once per frame, and the workspace (and the disk) only changes when the answer is complete.
// With tools, one answer is a loop: the model asks for actions, they are run, their results go back to the model,
// until it answers in plain text.
import { useSyncExternalStore } from 'react';
import { agentArtifactsDir, cancelChat, errorText, native, streamChat } from './bridge';
import type { WireMessage } from './bridge';
import { systemWithContext } from './chat-context';
import { now, ticketStatusLabel, uid } from './model';
import type { Agent, Conversation, Step, Workspace } from './model';
import { cleanNoteHtml } from './rich-note';
import { fileRoots, runTool, saveAwaited, toolDefinitions, toolsPrompt, toolStatus, usesTools } from './tools';
import type { AwaitedFile, ToolContext } from './tools';

export const contextMarker = '\n\n--- Contexte EpiDesk partagé ---\n';
/** A question put to the user in the middle of an answer (before a file is changed). */
export type Confirmation = { title: string; detail: string; preview: string; answer: (allowed: boolean) => void };
export type RunningChat = { conversationId: string; request: string; text: string; status: string; thinking: string; steps: Step[]; confirm?: Confirmation; stopped: boolean };
const MAX_ROUNDS = 8;
const running = new Map<string, RunningChat>(); // one request at a time per agent
const failures = new Map<string, string>(); // last error per conversation
const listeners = new Set<() => void>();
let version = 0, frame = 0;
const emit = () => { version++; listeners.forEach(listener => listener()); };
const emitSoon = () => { if (frame) return; frame = requestAnimationFrame(() => { frame = 0; emit(); }); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
/** Re-renders the caller whenever a request starts, writes or ends. */
export function useChats() { useSyncExternalStore(subscribe, () => version); return { running, failures }; }
export function stopChat(agentId: string) { const current = running.get(agentId); if (!current) return; current.stopped = true; current.confirm?.answer(false); void cancelChat(current.request); }
export function clearChatError(conversationId: string) { if (failures.delete(conversationId)) emit(); }

export function projectContext(data: Workspace, projectId: string) {
  const project = data.projects.find(item => item.id === projectId);
  if (!project) return '';
  const tickets = data.tickets.filter(ticket => ticket.projectId === project.id);
  return `${contextMarker}Projet : ${project.name}\n${project.description}${tickets.length ? '\nTickets :\n' + tickets.slice(0, 20).map(ticket => `- [${ticketStatusLabel(ticket.status, data)}] ${ticket.title}${ticket.description ? ': ' + ticket.description.slice(0, 400) : ''}`).join('\n') : ''}`;
}
/** What the model is told about earlier turns. With `replay`, the actions of the latest answers come back as the tool calls
 *  they were, with their results: a sentence saying "done" would teach the model to write that sentence instead of acting. */
export function wireHistory(messages: Conversation['messages'], replay = false): WireMessage[] {
  const wire: WireMessage[] = [], from = messages.length - 12;
  messages.forEach((message, index) => {
    const steps = replay && message.role === 'assistant' && index >= from ? (message.steps ?? []).filter(step => step.args && step.result).slice(-12) : [];
    if (steps.length) {
      wire.push({ role: 'assistant', content: '', tool_calls: steps.map((step, at) => ({ id: `h${index}_${at}`, type: 'function' as const, function: { name: step.tool, arguments: step.args! } })) });
      steps.forEach((step, at) => wire.push({ role: 'tool', tool_call_id: `h${index}_${at}`, content: step.result! }));
    }
    wire.push({ role: message.role, content: message.content });
  });
  return wire;
}

type Update = (change: (prev: Workspace) => Workspace) => void;
type Notify = (message: string, error?: boolean) => void;
let artifactsFolder: Promise<string> | undefined;
const artifacts = () => artifactsFolder ??= native ? agentArtifactsDir().catch(() => '') : Promise.resolve('');

/** Starts a request and returns the conversation it belongs to (null when nothing was sent). The answer arrives in the background. */
export function sendChatMessage({ agent, conversation, text, context = '', retry = false, data, current, update, toast }: { agent: Agent; conversation?: Conversation; text: string; context?: string; retry?: boolean; data: Workspace; current?: () => Workspace; update: Update; toast: Notify }): string | null {
  if (running.has(agent.id) || (!retry && !text.trim())) return null;
  if (conversation && conversation.messages.length >= 100 && !retry) { toast('Ouvre une nouvelle conversation pour continuer.', true); return null; }
  if (!conversation && data.conversations.length >= 1000) { toast('Supprime une ancienne conversation avant de continuer.', true); return null; }
  const target: Conversation = conversation ?? { id: uid(), agentId: agent.id, title: text.trim().slice(0, 60), messages: [], updatedAt: now() };
  const messages: Conversation['messages'] = retry ? target.messages : [...target.messages, { id: uid(), role: 'user', content: text.trim() + context, at: now() }];
  if (!messages.length) return null;
  const request = uid(), state: RunningChat = { conversationId: target.id, request, text: '', status: '', thinking: '', steps: [], stopped: false };
  running.set(agent.id, state);
  failures.delete(target.id); emit();
  if (!retry) update(prev => ({ ...prev, conversations: conversation ? prev.conversations.map(item => item.id === target.id ? { ...item, messages, updatedAt: now() } : item) : [{ ...target, messages }, ...prev.conversations] }));
  const latest = current ?? (() => data);
  void (async () => {
    let failure = '';
    try {
      const withTools = usesTools(agent), roots = withTools ? fileRoots(latest(), agent, await artifacts()) : [];
      const tools = withTools ? toolDefinitions(latest(), roots.length > 0) : undefined;
      // The workspace summary and the tool rules travel with the instructions of each request; they are never stored in the conversation.
      const informed = { ...agent, system: systemWithContext(agent, latest(), new Date(), withTools ? toolsPrompt(roots) : '') };
      const wire = wireHistory(messages, withTools);
      const confirm = (question: { title: string; detail: string; preview: string }) => new Promise<boolean>(resolve => {
        if (state.stopped) { resolve(false); return; }
        state.confirm = { ...question, answer: allowed => { state.confirm = undefined; emit(); resolve(allowed); } };
        emit();
      });
      const context: ToolContext = { current: latest, update, agent, roots, confirm, sanitize: cleanNoteHtml };
      // A file announced by a tool call: the next answer is its content, asked without tools so that it can only be written.
      let awaited: AwaitedFile | undefined, ask = '';
      for (let round = 0; (round < MAX_ROUNDS || awaited) && !state.stopped; round++) {
        if (awaited) { state.status = `Rédige ${awaited.relative}…`; emit(); }
        const outcome = await streamChat(informed, wire, request, event => {
          if (running.get(agent.id) !== state) return;
          if (event.type === 'delta') { state.text += event.text; state.status = ''; } else if (event.type === 'thinking') state.thinking = (state.thinking + event.text).slice(-20_000); else state.status = event.type === 'tool' ? toolStatus(event.name, event.size) : event.text;
          emitSoon();
        }, awaited ? undefined : tools);
        if (awaited) {
          const saved = outcome.cancelled ? { step: { tool: awaited.tool, label: `Arrêté : « ${awaited.shown} » n’a pas été enregistré.`, ok: false } } : await saveAwaited(awaited, outcome.text, context);
          state.steps = [...state.steps, saved.step].slice(-80); emit();
          break;
        }
        if (outcome.cancelled || !outcome.tool_calls.length) break;
        const calls = outcome.tool_calls.slice(0, 12);
        wire.push({ role: 'assistant', content: outcome.text, tool_calls: calls.map(call => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments } })) });
        for (const call of calls) {
          state.status = 'Action en cours…'; emit();
          const done: { result: string; step: Step; awaiting?: AwaitedFile } = state.stopped ? { result: 'Interrompu par l’utilisateur.', step: { tool: call.name, label: 'Interrompu', ok: false } } : await runTool(call, context);
          // One file at a time: its content is the whole next answer.
          if (done.awaiting && awaited) { wire.push({ role: 'tool', tool_call_id: call.id, content: `Un fichier à la fois : écris d’abord « ${awaited.shown} ». Tu pourras créer celui-ci ensuite.` }); continue; }
          if (done.awaiting) { awaited = done.awaiting; ask = done.result; } else state.steps = [...state.steps, done.step].slice(-80);
          wire.push({ role: 'tool', tool_call_id: call.id, content: done.result.slice(0, 60_000) });
          emit();
        }
        // Other results came after the announced file: say again what the next answer must be.
        if (awaited && wire.at(-1)?.content !== ask) wire.push({ role: 'user', content: ask });
        // What the model wrote before acting stays above what it writes next; before a file, only the file is kept.
        state.text = awaited ? '' : state.text.trim() ? `${state.text.trim()}\n\n` : '';
        state.status = '';
        if (round === MAX_ROUNDS - 1 && !awaited) state.text += '_(Arrêt après plusieurs séries d’actions : relance si la tâche n’est pas finie.)_';
      }
    } catch (error) { failure = errorText(error); }
    finally {
      // A stopped or failed answer keeps what was already written and done.
      const answer = state.text.trim().slice(0, 100_000) || (state.steps.some(step => step.ok) ? 'C’est fait.' : '');
      if (answer || state.steps.length) update(prev => ({ ...prev, conversations: prev.conversations.map(item => item.id === target.id && item.messages.length < 500 ? { ...item, messages: [...item.messages, { id: uid(), role: 'assistant' as const, content: answer || 'Je n’ai pas pu terminer.', at: now(), ...(state.thinking.trim() ? { thinking: state.thinking.trim().slice(0, 20_000) } : {}), ...(state.steps.length ? { steps: state.steps } : {}) }], updatedAt: now() } : item) }));
      if (failure) { failures.set(target.id, failure); toast(failure, true); }
      running.delete(agent.id); emit();
    }
  })();
  return target.id;
}
