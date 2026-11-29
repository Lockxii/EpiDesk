// Conversations in progress. The text being written lives here, outside the workspace: tokens repaint the
// open conversation once per frame, and the workspace (and the disk) only changes when the answer is complete.
// With tools, one answer is a loop: the model asks for actions, they are run, their results go back to the model,
// until it answers in plain text.
import { useSyncExternalStore } from 'react';
import { runAgentAction } from './agent-actions';
import { agentArtifactsDir, agentRun, agentRunStop, cancelChat, errorText, native, openLink, streamChat } from './bridge';
import type { WireMessage } from './bridge';
import { systemWithContext } from './chat-context';
import { forcedTool, mentionContext } from './mentions';
import type { Mention } from './mentions';
import { now, uid } from './model';
import type { Agent, Conversation, Permission, Step, Workspace } from './model';
import { cleanNoteHtml } from './rich-note';
import { effortOf, fileRoots, modeOf, normalUrl, realWeb, runningStatus, runTool, saveAwaited, toolDefinitions, toolGroups, toolsPrompt, toolStatus, urlsIn, usesTools, withPermission } from './tools';
import type { AwaitedFile, ToolContext } from './tools';

export const contextMarker = '\n\n--- Contexte EpiDesk partagé ---\n';
/** A question put to the user in the middle of an answer (before a file is changed). */
export type Confirmation = { title: string; detail: string; preview: string; permission?: Permission; answer: (allowed: boolean, always?: boolean) => void };
export type RunningChat = { conversationId: string; request: string; text: string; status: string; thinking: string; steps: Step[]; confirm?: Confirmation; stopped: boolean };
const MAX_ROUNDS = 10;
const running = new Map<string, RunningChat>(); // one request at a time per agent
const failures = new Map<string, string>(); // last error per conversation
const listeners = new Set<() => void>();
let version = 0, frame = 0;
const emit = () => { version++; listeners.forEach(listener => listener()); };
const emitSoon = () => { if (frame) return; frame = requestAnimationFrame(() => { frame = 0; emit(); }); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
/** Re-renders the caller whenever a request starts, writes or ends. */
export function useChats() { useSyncExternalStore(subscribe, () => version); return { running, failures }; }
/** The request an agent is answering, if any (read by the tests of the answer loop). */
export const chatState = (agentId: string) => running.get(agentId);
export function stopChat(agentId: string) { const current = running.get(agentId); if (!current) return; current.stopped = true; current.confirm?.answer(false); void cancelChat(current.request); void agentRunStop(current.request); }
export function clearChatError(conversationId: string) { if (failures.delete(conversationId)) emit(); }

/** What is shared with a message: the project joined under the field and the items named with "@", each one once. */
export function sharedContext(data: Workspace, projectId: string, mentions: Mention[] = []) {
  const joined = projectId && data.projects.some(item => item.id === projectId) && !mentions.some(item => item.kind === 'project' && item.id === projectId) ? [{ kind: 'project' as const, id: projectId }] : [];
  const text = mentionContext(data, [...joined, ...mentions]);
  return text ? `${contextMarker}${text}` : '';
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
type Notify = (message: string, error?: boolean, action?: { label: string; run: () => void }) => void;
/** Addresses an agent may reach without asking: those the user wrote, those of the workspace, and those earlier searches and pages gave. */
export function knownAddresses(data: Workspace, messages: Conversation['messages']): Set<string> {
  const known = new Set<string>(), add = (value: string) => { const key = normalUrl(value); if (key) known.add(key); };
  for (const link of data.resources) add(link.url);
  for (const project of data.projects) add(project.repo);
  add(data.profile.github); add(data.profile.website);
  for (const message of messages) {
    if (message.role === 'user') urlsIn(message.content).forEach(add);
    for (const step of message.steps ?? []) { if (step.url) add(step.url); if (['web_search', 'wikipedia', 'read_page'].includes(step.tool)) urlsIn(step.result ?? '').forEach(add); }
  }
  return known;
}
/** The tool results of the answer in progress take a bounded room (the local model reads 16 000 tokens in all): beyond it, the oldest long ones are cut. */
export function boundResults(wire: WireMessage[], from: number, room = 18_000) {
  let total = 0;
  for (let index = wire.length - 1; index >= from; index--) {
    const message = wire[index];
    if (message.role !== 'tool') continue;
    total += message.content.length;
    if (total > room && message.content.length > 500) wire[index] = { ...message, content: `${message.content.slice(0, 300)}… (résultat raccourci pour gagner de la place)` };
  }
}
let artifactsFolder: Promise<string> | undefined;
/** The folder where agents keep the documents they write (empty in the web preview). Asked once. */
export const artifactsDir = () => artifactsFolder ??= native ? agentArtifactsDir().catch(() => '') : Promise.resolve('');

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
      // The mode decides what is offered: reading tools in Chat, plus the checklist in Plan, everything in Code and in Yolo.
      const withTools = usesTools(agent), mode = modeOf(agent), roots = withTools ? fileRoots(latest(), agent, await artifactsDir()) : [], groups = toolGroups(agent);
      const tools = withTools ? toolDefinitions(latest(), roots.length > 0, groups, mode) : undefined, level = effortOf(agent);
      // The workspace summary and the tool rules travel with the instructions of each request; they are never stored in the conversation.
      const informed: Agent = { ...agent, system: systemWithContext(agent, latest(), new Date(), withTools ? toolsPrompt(roots, groups, mode) : '', mode !== 'chat'), effort: level === 'auto' ? undefined : level };
      const wire = wireHistory(messages, withTools), turn = wire.length;
      // "/tool" anywhere in the message: the first request offers that tool alone and requires a call. The model
      // reads the request without the command; the conversation keeps what was typed.
      const typed = messages.at(-1)?.role === 'user' ? messages.at(-1)!.content.split(contextMarker)[0] : '';
      const forced = tools ? forcedTool(typed, tools.map(item => item.function.name)) : null;
      // tool_choice constrains the output grammar but does not tell the model it must call: without this instruction,
      // it may keep writing conclusions because the server cannot accept the end of an answer without the required call.
      if (forced) { const last = wire[wire.length - 1]; wire[wire.length - 1] = { ...last, content: `Appelle d’abord l’outil ${forced.tool} avant de répondre à cette demande.\n\n${forced.rest}${last.content.slice(typed.length)}` }; }
      const confirm = (question: { title: string; detail: string; preview: string; permission?: Permission }) => new Promise<boolean>(resolve => {
        if (state.stopped) { resolve(false); return; }
        // « Always »: the permission is kept with the agent, and the same kind of action is not asked again, starting with this answer.
        state.confirm = { ...question, answer: (allowed, always) => { state.confirm = undefined; if (allowed && always && question.permission) { const what = question.permission; update(prev => ({ ...prev, agents: prev.agents.map(item => item.id === agent.id ? withPermission(item, what, true) : item) })); } emit(); resolve(allowed); } };
        emit();
      });
      const context: ToolContext = { current: latest, update, get agent() { return latest().agents.find(item => item.id === agent.id) ?? agent; }, roots, confirm, sanitize: cleanNoteHtml, web: groups.web ? realWeb : undefined, known: knownAddresses(latest(), messages), browse: openLink,
        run: groups.commands ? (root, relative, command) => agentRun(root, relative, command, request) : undefined, app: runAgentAction, undo: (text, restore) => toast(text, false, { label: 'Annuler', run: restore }) };
      // A file announced by a tool call: the next answer is its content, asked without tools so that it can only be written.
      let awaited: AwaitedFile | undefined, ask = '';
      for (let round = 0; (round < MAX_ROUNDS || awaited) && !state.stopped; round++) {
        if (awaited) { state.status = `Rédige ${awaited.relative}…`; emit(); }
        boundResults(wire, turn);
        const outcome = await streamChat(informed, wire, request, event => {
          if (running.get(agent.id) !== state) return;
          if (event.type === 'delta') { state.text += event.text; state.status = ''; } else if (event.type === 'thinking') state.thinking = (state.thinking + event.text).slice(-20_000); else state.status = event.type === 'tool' ? toolStatus(event.name, event.size) : event.text;
          emitSoon();
        }, awaited ? undefined : round === 0 && forced ? tools!.filter(item => item.function.name === forced.tool) : tools, !awaited && round === 0 && forced ? 'required' : undefined);
        if (awaited) {
          const saved = outcome.cancelled ? { step: { tool: awaited.tool, label: `Arrêté : « ${awaited.shown} » n’a pas été enregistré.`, ok: false } } : await saveAwaited(awaited, outcome.text, context);
          state.steps = [...state.steps, saved.step].slice(-80); emit();
          break;
        }
        // Some compatible servers ignore tool_choice: never accept an ordinary reply or another action in place of the requested tool.
        if (!outcome.cancelled && round === 0 && forced && (!outcome.tool_calls.length || outcome.tool_calls.some(call => call.name !== forced.tool))) {
          state.text = '';
          throw new Error(`L’agent n’a pas utilisé /${forced.tool} comme demandé. Réessaie le message.`);
        }
        if (outcome.cancelled || !outcome.tool_calls.length) break;
        const calls = outcome.tool_calls.slice(0, 12);
        wire.push({ role: 'assistant', content: outcome.text, tool_calls: calls.map(call => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments } })) });
        for (const call of calls) {
          state.status = runningStatus(call.name); emit();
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
