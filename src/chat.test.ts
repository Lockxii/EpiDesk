// The loop of an answer, with the model replaced by scripted replies: what the user answers to a question in the
// middle of an answer (once, always, no) and what it changes for the actions that follow.
import { describe, expect, it, vi } from 'vitest';
vi.mock('./bridge', async original => ({ ...(await original<typeof import('./bridge')>()), streamChat: vi.fn(), cancelChat: vi.fn(async () => undefined), agentRunStop: vi.fn(async () => undefined), webSearch: vi.fn(async () => [{ title: 'Projets débutants', url: 'https://example.org/projets', snippet: 'Un mini-jeu ou un outil en ligne de commande.' }]) }));
import { streamChat, webSearch } from './bridge';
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

describe('a tool explicitly requested with /', () => {
  async function ask() {
    let data = initialWorkspace();
    const agent: Agent = { id: 'forced', name: 'Bonsai', provider: 'local', endpoint: 'http://127.0.0.1', model: 'm', system: '', color: '#ffffff', connection: 'api', thinking: true, effort: 'max', folders: [], autoWrite: false, mode: 'yolo' };
    data.agents.push(agent);
    const toast = vi.fn();
    sendChatMessage({ agent, text: 'Trouve /web_search des idées de projet', context: '\n\n--- Contexte EpiDesk partagé ---\nProjet cité', data, current: () => data, update: change => { data = change(data); }, toast });
    await vi.waitFor(() => { if (chatState(agent.id)) throw new Error('réponse en cours'); });
    return { data, toast };
  }

  it('requires only that tool first, executes it and restores the other tools afterwards', async () => {
    vi.mocked(streamChat).mockReset();
    vi.mocked(webSearch).mockClear();
    vi.mocked(streamChat).mockImplementationOnce(async (_agent, messages, _request, _event, tools, choice) => {
      expect(messages.at(-1)?.content).toBe('Appelle d’abord l’outil web_search avant de répondre à cette demande.\n\nTrouve des idées de projet\n\n--- Contexte EpiDesk partagé ---\nProjet cité');
      expect((tools as { function: { name: string } }[]).map(tool => tool.function.name)).toEqual(['web_search']);
      expect(choice).toBe('required');
      return { text: '', cancelled: false, tool_calls: [{ id: 'search', name: 'web_search', arguments: '{"query":"projets débutants"}' }] };
    }).mockImplementationOnce(async (_agent, messages, _request, onEvent, tools, choice) => {
      expect(messages.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'search', content: expect.stringContaining('https://example.org/projets') });
      expect((tools as { function: { name: string } }[]).map(tool => tool.function.name)).toContain('create_ticket');
      expect(choice).toBeUndefined();
      onEvent({ type: 'delta', text: 'Voici les pistes trouvées.' });
      return { text: 'Voici les pistes trouvées.', cancelled: false, tool_calls: [] };
    });
    const test = await ask();
    expect(streamChat).toHaveBeenCalledTimes(2);
    expect(webSearch).toHaveBeenCalledWith('projets débutants');
    expect(test.toast).not.toHaveBeenCalled();
    expect(test.data.conversations[0].messages[0].content).toContain('/web_search');
    expect(test.data.conversations[0].messages.at(-1)).toMatchObject({ role: 'assistant', content: 'Voici les pistes trouvées.', steps: [{ tool: 'web_search', ok: true }] });
  });

  it.each(['no tool', 'another tool'])('shows an error when the server returns %s instead of the requested tool', async kind => {
    vi.mocked(streamChat).mockReset();
    vi.mocked(webSearch).mockClear();
    vi.mocked(streamChat).mockImplementationOnce(async (_agent, _messages, _request, onEvent) => {
      onEvent({ type: 'delta', text: 'Pas besoin de recherche.' });
      return { text: 'Pas besoin de recherche.', cancelled: false, tool_calls: kind === 'no tool' ? [] : [{ id: 'wrong', name: 'create_ticket', arguments: '{"title":"Non demandé"}' }] };
    });
    const test = await ask();
    expect(test.toast).toHaveBeenCalledWith('L’agent n’a pas utilisé /web_search comme demandé. Réessaie le message.', true);
    expect(test.data.tickets).toEqual([]);
    expect(test.data.conversations[0].messages.map(message => message.role)).toEqual(['user']);
    expect(webSearch).not.toHaveBeenCalled();
    expect(streamChat).toHaveBeenCalledTimes(1);
  });
});
