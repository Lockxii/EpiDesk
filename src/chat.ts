// Conversations in progress. The text being written lives here, outside the workspace: tokens repaint the
// open conversation once per frame, and the workspace (and the disk) only changes when the answer is complete.
import { useSyncExternalStore } from 'react';
import { cancelChat, errorText, streamChat } from './bridge';
import { knowsWorkspace, systemWithContext } from './chat-context';
import { now, ticketStatusLabel, uid } from './model';
import type { Agent, Conversation, Workspace } from './model';

export const contextMarker = '\n\n--- Contexte EpiDesk partagé ---\n';
export type RunningChat = { conversationId: string; request: string; text: string; status: string };
const running = new Map<string, RunningChat>(); // one request at a time per agent
const failures = new Map<string, string>(); // last error per conversation
const listeners = new Set<() => void>();
let version = 0, frame = 0;
const emit = () => { version++; listeners.forEach(listener => listener()); };
const emitSoon = () => { if (frame) return; frame = requestAnimationFrame(() => { frame = 0; emit(); }); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
/** Re-renders the caller whenever a request starts, writes or ends. */
export function useChats() { useSyncExternalStore(subscribe, () => version); return { running, failures }; }
export function stopChat(agentId: string) { const current = running.get(agentId); if (current) void cancelChat(current.request); }
export function clearChatError(conversationId: string) { if (failures.delete(conversationId)) emit(); }

export function projectContext(data: Workspace, projectId: string) {
  const project = data.projects.find(item => item.id === projectId);
  if (!project) return '';
  const tickets = data.tickets.filter(ticket => ticket.projectId === project.id);
  return `${contextMarker}Projet : ${project.name}\n${project.description}${tickets.length ? '\nTickets :\n' + tickets.slice(0, 20).map(ticket => `- [${ticketStatusLabel(ticket.status, data)}] ${ticket.title}${ticket.description ? ': ' + ticket.description.slice(0, 400) : ''}`).join('\n') : ''}`;
}

type Update = (change: (prev: Workspace) => Workspace) => void;
type Notify = (message: string, error?: boolean) => void;
/** Starts a request and returns the conversation it belongs to (null when nothing was sent). The answer arrives in the background. */
export function sendChatMessage({ agent, conversation, text, context = '', retry = false, data, update, toast }: { agent: Agent; conversation?: Conversation; text: string; context?: string; retry?: boolean; data: Workspace; update: Update; toast: Notify }): string | null {
  if (running.has(agent.id) || (!retry && !text.trim())) return null;
  if (conversation && conversation.messages.length >= 100 && !retry) { toast('Ouvre une nouvelle conversation pour continuer.', true); return null; }
  if (!conversation && data.conversations.length >= 1000) { toast('Supprime une ancienne conversation avant de continuer.', true); return null; }
  const current: Conversation = conversation ?? { id: uid(), agentId: agent.id, title: text.trim().slice(0, 60), messages: [], updatedAt: now() };
  const messages: Conversation['messages'] = retry ? current.messages : [...current.messages, { id: uid(), role: 'user', content: text.trim() + context, at: now() }];
  if (!messages.length) return null;
  const request = uid();
  running.set(agent.id, { conversationId: current.id, request, text: '', status: '' });
  failures.delete(current.id); emit();
  if (!retry) update(prev => ({ ...prev, conversations: conversation ? prev.conversations.map(item => item.id === current.id ? { ...item, messages, updatedAt: now() } : item) : [{ ...current, messages }, ...prev.conversations] }));
  // The workspace summary travels with the instructions of each request; it is never stored in the conversation.
  const informed = knowsWorkspace(agent) ? { ...agent, system: systemWithContext(agent, data) } : agent;
  void (async () => {
    try {
      const outcome = await streamChat(informed, messages, request, event => {
        const state = running.get(agent.id);
        if (!state || state.request !== request) return;
        if (event.type === 'delta') { state.text += event.text; state.status = ''; } else state.status = event.text;
        emitSoon();
      });
      // A stopped answer keeps what was already written.
      const answer = outcome.text.trim().slice(0, 100_000);
      if (answer) update(prev => ({ ...prev, conversations: prev.conversations.map(item => item.id === current.id && item.messages.length < 500 ? { ...item, messages: [...item.messages, { id: uid(), role: 'assistant' as const, content: answer, at: now() }], updatedAt: now() } : item) }));
    } catch (error) { failures.set(current.id, errorText(error)); toast(errorText(error), true); }
    finally { running.delete(agent.id); emit(); }
  })();
  return current.id;
}
