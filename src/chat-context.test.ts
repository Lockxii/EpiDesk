import { describe, expect, it } from 'vitest';
import { initialWorkspace } from './model';
import type { Agent, Workspace } from './model';
import { knowsWorkspace, systemWithContext, workspaceContext } from './chat-context';

const now = new Date('2027-02-01T10:00:00');
const agent = (provider: Agent['provider'], workspace?: boolean): Agent => ({ id: 'a', name: 'Agent', provider, endpoint: 'http://127.0.0.1', model: 'm', system: 'Tu es un mentor.', color: '#ffffff', connection: 'api', thinking: false, workspace, folders: [], autoWrite: false });
function sample(): Workspace {
  const data = initialWorkspace();
  data.profile.name = 'Alex';
  data.projects.push({ id: 'p1', name: 'Mini shell', description: 'Un shell POSIX minimal', color: '#013AFB', icon: 'code', iconMode: 'auto', status: 'active', due: '2027-02-20', tags: ['C'], repo: '', folder: '', createdAt: '' });
  const ticket = (id: string, title: string, status: string, priority: string, due: string) => ({ id, title, description: '', projectId: 'p1', status, priority, due, createdAt: '', color: '', labels: [], order: 0, checklist: [], comments: [], attachments: [] });
  data.tickets.push(ticket('t1', 'Écrire le parser', 'todo', 'high', '2027-01-30'), ticket('t2', 'Gérer les pipes', 'doing', 'medium', ''), ticket('t3', 'Lire le sujet', 'done', 'low', ''));
  data.tickets[0].checklist = [{ id: 'c1', text: 'lexer', done: true }, { id: 'c2', text: 'AST', done: false }];
  data.events.push({ id: 'e1', title: 'Soutenance', date: '2027-02-03', time: '14:00', duration: 45, kind: 'campus', location: 'Amphi 2', color: '', series: '' }, { id: 'e2', title: 'Trop loin', date: '2027-04-01', time: '09:00', duration: 60, kind: 'personal', location: '', color: '', series: '' }, { id: 'e3', title: 'Passé', date: '2027-01-15', time: '09:00', duration: 60, kind: 'personal', location: '', color: '', series: '' });
  data.notes.push({ id: 'n1', title: 'Commandes git', body: '<p>git rebase &amp; <b>cherry-pick</b></p><img data-media="x.webp">', format: 'html', pinned: false, updatedAt: '2027-01-31T10:00:00.000Z', tags: ['outils'] });
  data.agents.push(agent('openai'));
  data.conversations.push({ id: 'c', agentId: 'a', title: 'Privé', messages: [{ id: 'm', role: 'user', content: 'message secret', at: '' }], updatedAt: '' });
  data.sessions.push({ id: 's1', projectId: 'p1', minutes: 50, at: new Date('2027-02-01T08:00:00').toISOString() });
  return data;
}

describe('workspace context given to an agent', () => {
  it('is on by default for the local model only, and follows an explicit choice', () => {
    expect(knowsWorkspace(agent('local'))).toBe(true);
    for (const provider of ['openai', 'anthropic', 'gemini', 'ollama', 'compatible'] as const) expect(knowsWorkspace(agent(provider))).toBe(false);
    expect(knowsWorkspace(agent('local', false))).toBe(false);
    expect(knowsWorkspace(agent('openai', true))).toBe(true);
  });
  it('writes what each date means today, so the model does not have to count days', () => {
    const data = sample();
    data.events.push({ id: 'e4', title: 'Atelier', date: '2027-02-02', time: '10:00', duration: 90, kind: 'campus', location: '', color: '', series: '' }, { id: 'e5', title: 'Daily', date: '2027-02-01', time: '09:30', duration: 15, kind: 'personal', location: '', color: '', series: '' });
    data.tickets[1].due = '2027-02-01';
    const text = workspaceContext(data, now);
    expect(text).toContain('- lundi 1 févr. 2027 (aujourd’hui) à 09:30, 15 min : Daily');
    expect(text).toContain('- mardi 2 févr. 2027 (demain) à 10:00, 90 min : Atelier');
    expect(text).toContain('Gérer les pipes [En cours] · priorité normale · projet Mini shell · échéance lundi 1 févr. 2027 (aujourd’hui)');
  });
  it('summarises projects, open tickets, the coming agenda, notes and focus', () => {
    const text = workspaceContext(sample(), now);
    expect(text).toContain('Prénom ou pseudo : Alex');
    expect(text).toContain('Aujourd’hui : lundi 1 février 2027.');
    expect(text).toContain('- Mini shell [en cours] · échéance samedi 20 févr. 2027 (dans 19 jours) · tickets : 2 ouverts, 1 terminé · C — Un shell POSIX minimal');
    expect(text).toContain('Tickets ouverts (2, plus 1 terminés non listés) :');
    expect(text).toContain('- Écrire le parser [À faire] · priorité haute · projet Mini shell · échéance samedi 30 janv. 2027 (en retard de 2 jours) · checklist 1/2');
    expect(text).toContain('- Gérer les pipes [En cours] · priorité normale · projet Mini shell · sans échéance');
    expect(text).not.toContain('Lire le sujet');
    expect(text.indexOf('Écrire le parser')).toBeLessThan(text.indexOf('Gérer les pipes'));
    expect(text).toContain('Agenda, événements des 14 prochains jours (1) :');
    expect(text).toContain('- mercredi 3 févr. 2027 (dans 2 jours) à 14:00, 45 min : Soutenance · Amphi 2');
    expect(text).not.toContain('Trop loin'); expect(text).not.toContain('Passé');
    expect(text).toContain('- Commandes git [outils] — git rebase & cherry-pick');
    expect(text).toContain('Temps de focus (minuteur de concentration, sans rapport avec l’agenda) : 50 min depuis lundi, objectif 300 min par semaine.');
    expect(text.trimEnd().endsWith('indique quoi faire dans l’app.')).toBe(true);
    expect(text).toContain('tutoie toujours cette personne');
  });
  it('never includes conversations, agents or anything outside the workspace content', () => {
    const text = workspaceContext(sample(), now);
    expect(text).not.toContain('message secret'); expect(text).not.toContain('Privé'); expect(text).not.toContain('http://127.0.0.1'); expect(text).not.toContain('x.webp');
  });
  it('says so when the workspace is empty and stays within its size limit when it is huge', () => {
    const empty = workspaceContext(initialWorkspace(), now);
    for (const line of ['Projets : aucun.', 'Notes : aucune.', 'Tickets ouverts : aucun.', 'Agenda des 14 prochains jours : aucun événement prévu.']) expect(empty).toContain(line);
    const data = sample();
    for (let index = 0; index < 400; index++) data.tickets.push({ ...data.tickets[1], id: `x${index}`, title: `Ticket numéro ${index} avec un titre assez long pour remplir`, description: 'd'.repeat(300) });
    const text = workspaceContext(data, now, 3000);
    expect(text.length).toBeLessThanOrEqual(3100);
    expect(text).toContain('non affichés');
  });
  it('adds the summary after the agent instructions, within the byte limit accepted by the desktop side', () => {
    const data = sample();
    expect(systemWithContext(agent('openai'), data, now)).toBe('Tu es un mentor.');
    const informed = systemWithContext(agent('local'), data, now);
    expect(informed.startsWith('Tu es un mentor.\n\n--- Espace EpiDesk')).toBe(true);
    // Long personal instructions leave less room: the summary shrinks, the total stays under the limit.
    const wordy = systemWithContext({ ...agent('local'), system: 'é'.repeat(8000) }, data, now);
    expect(wordy).toContain('--- Espace EpiDesk');
    expect(new TextEncoder().encode(wordy).length).toBeLessThanOrEqual(20_000);
    expect(systemWithContext({ ...agent('local'), system: 'é'.repeat(9300) }, data, now)).toBe('é'.repeat(9300));
  });
  it('lists the reminders that wait and the checklists in progress, and stays read-only in Chat mode', () => {
    const data = sample();
    const reminder = (id: string, title: string, at: string, extra: Partial<Workspace['reminders'][number]> = {}): Workspace['reminders'][number] => ({ id, title, at, note: '', projectId: '', done: false, notified: false, createdAt: '', ...extra });
    data.reminders.push(reminder('r1', 'Finir le projet', '2027-02-01T18:00', { projectId: 'p1' }), reminder('r2', 'Appeler le tuteur', '2027-02-01T09:00'), reminder('r3', 'Déjà fait', '2027-01-30T09:00', { done: true }));
    data.checklists.push({ id: 'l1', title: 'Soutenance', items: [{ id: 'i1', text: 'Slides', done: true }, { id: 'i2', text: 'Répéter', done: false }], projectId: '', remindAt: '', notified: false, createdAt: '', source: 'agent' }, { id: 'l2', title: 'Terminée', items: [{ id: 'i3', text: 'x', done: true }], projectId: '', remindAt: '', notified: false, createdAt: '', source: 'manual' });
    const context = workspaceContext(data, now);
    expect(context).toContain('Rappels en attente (2) :');
    expect(context).toContain('à 09:00 : Appeler le tuteur · heure passée\n');
    expect(context).toContain('(aujourd’hui) à 18:00 : Finir le projet · projet Mini shell');
    expect(context).toContain('Checklists en cours (1), étapes validées par l’utilisateur :\n- Soutenance : 1/2 validées · reste : Répéter');
    expect(context).not.toContain('Déjà fait');
    expect(context).not.toContain('Terminée');
    // With tools the summary says the agent can act, except in Chat mode where it only reads.
    expect(systemWithContext(agent('local'), data, now, '--- Outils ---')).not.toContain('(lecture seule)');
    expect(systemWithContext(agent('local'), data, now, '--- Outils ---', false)).toContain('(lecture seule)');
  });
  it('is identical from one message to the next while nothing changes', () => {
    const data = sample();
    expect(workspaceContext(data, now)).toBe(workspaceContext(data, new Date('2027-02-01T18:30:00')));
  });
});
