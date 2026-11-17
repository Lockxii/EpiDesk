// The loop of an answer, with the model replaced by scripted replies: what the user answers to a question in the
// middle of an answer (once, always, no) and what it changes for the actions that follow.
import { describe, expect, it, vi } from 'vitest';
vi.mock('./bridge', async original => ({ ...(await original<typeof import('./bridge')>()), streamChat: vi.fn(), cancelChat: vi.fn(async () => undefined), agentRunStop: vi.fn(async () => undefined) }));
import { streamChat } from './bridge';
import { chatState, sendChatMessage } from './chat';
import { initialWorkspace } from './model';
import type { Agent, Workspace } from './model';

vi.stubGlobal('requestAnimationFrame', (run: () => void) => setTimeout(run, 0));
const ticket = (id: string, title: string): Workspace['tickets'][number] => ({ id, title, description: '', projectId: '', status: 'todo', priority: 'medium', due: '', createdAt: '', color: '', labels: [], order: 0, checklist: [], comments: [], attachments: [] });
/** A workspace with a local agent and two tickets; the model asks to delete both, then says it is done. */
function start(extra: Partial<Agent> = {}) {
  let data = initialWorkspace();
  const agent: Agent = { id: 'a', name: 'Bonsai', provider: 'local', endpoint: 'http://127.0.0.1', model: 'm', system: '', color: '#ffffff', connection: 'api', thinking: false, folders: [], autoWrite: false, ...extra };
  data.agents.push(agent); data.tickets.push(ticket('t1', 'Maquette'), ticket('t2', 'Parser'));
  const call = (id: string, name: string) => ({ id, name: 'delete_item', arguments: JSON.stringify({ type: 'ticket', name }) });
  vi.mocked(streamChat).mockReset();
  // The text of an answer arrives in pieces, as events; the reply only carries the calls.
  vi.mocked(streamChat).mockResolvedValueOnce({ text: '', tool_calls: [call('1', 'Maquette'), call('2', 'Parser')], cancelled: false }).mockImplementation(async (_agent, _messages, _request, onEvent) => { onEvent({ type: 'delta', text: 'C’est supprimé.' }); return { text: 'C’est supprimé.', tool_calls: [], cancelled: false }; });
  const update = (change: Workspace | ((prev: Workspace) => Workspace)) => { data = typeof change === 'function' ? change(data) : change; };
  const id = sendChatMessage({ agent, text: 'Supprime mes deux tickets', data, current: () => data, update, toast: vi.fn() });
  const question = () => vi.waitFor(() => { const confirm = chatState('a')?.confirm; if (!confirm) throw new Error('aucune question'); return confirm; });
  const end = () => vi.waitFor(() => { if (chatState('a')) throw new Error('réponse en cours'); });
  return { id, question, end, get data() { return data; } };
}

describe('a question in the middle of an answer', () => {
  it('answered « always » keeps the permission with the agent and is not asked again, starting with this answer', async () => {
    const test = start();
    const first = await test.question();
    expect([first.title, first.detail, first.permission]).toEqual(['Bonsai veut supprimer un ticket', 'Maquette', 'delete']);
    first.answer(true, true);
    await test.end();
    // The second deletion of the same answer went through without a question.
    expect(test.data.tickets).toEqual([]);
    expect(test.data.agents[0]).toMatchObject({ autoWrite: false, allow: ['delete'] });
    const answer = test.data.conversations[0].messages.at(-1)!;
    expect(answer.content).toBe('C’est supprimé.');
    expect(answer.steps?.map(step => `${step.ok}:${step.label}`)).toEqual(['true:Ticket supprimé : Maquette', 'true:Ticket supprimé : Parser']);
    // The next message does not ask either: the agent of the workspace holds the permission.
    const again = start({ allow: ['delete'] });
    await again.end();
    expect(again.data.tickets).toEqual([]);
  });
  it('answered once asks again for the next action; a refusal changes nothing and keeps no permission', async () => {
    const test = start();
    (await test.question()).answer(true);
    const second = await vi.waitFor(() => { const confirm = chatState('a')?.confirm; if (!confirm || confirm.detail !== 'Parser') throw new Error('pas encore'); return confirm; });
    second.answer(false, true);
    await test.end();
    expect(test.data.tickets.map(item => item.title)).toEqual(['Parser']);
    expect(test.data.agents[0].allow).toBeUndefined();
    expect(test.data.conversations[0].messages.at(-1)!.steps?.map(step => step.ok)).toEqual([true, false]);
  });
  it('is never asked in Yolo, and never changes anything in Chat', async () => {
    const yolo = start({ mode: 'yolo' });
    await yolo.end();
    expect(yolo.data.tickets).toEqual([]);
    const chat = start({ mode: 'chat' });
    await chat.end();
    expect(chat.data.tickets.length).toBe(2);
    expect(chat.data.conversations[0].messages.at(-1)!.steps?.map(step => step.ok)).toEqual([false, false]);
    // In Chat the deletion is not even offered to the model.
    const offered = (vi.mocked(streamChat).mock.calls[0][4] as { function: { name: string } }[] | undefined)?.map(item => item.function.name) ?? [];
    expect(offered).toContain('list_tickets');
    expect(offered).not.toContain('delete_item');
  });
});
