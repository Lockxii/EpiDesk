import { describe, expect, it } from 'vitest';
import { contextMarker, sharedContext } from './chat';
import { forcedTool, mentionContext, mentionItems, mentionsIn, searchMentions, searchTools, triggerAt } from './mentions';
import { initialWorkspace } from './model';
import type { Workspace } from './model';

const now = new Date(2026, 10, 16, 9);
function sample(): Workspace {
  const data = initialWorkspace();
  const ticket = (id: string, title: string, extra: Partial<Workspace['tickets'][number]> = {}) => ({ id, title, description: '', projectId: '', status: 'todo', priority: 'medium', due: '', createdAt: `2026-11-0${id.slice(1)}`, color: '', labels: [], order: 0, checklist: [], comments: [], attachments: [], ...extra });
  data.projects.push({ id: 'p1', name: 'Mini shell', description: 'Un shell en C', color: '#013AFB', icon: 'terminal', iconMode: 'auto', status: 'active', due: '', tags: [], repo: '', folder: '', createdAt: '' }, { id: 'p2', name: 'Mini', description: '', color: '#013AFB', icon: 'code', iconMode: 'auto', status: 'idea', due: '', tags: [], repo: '', folder: '', createdAt: '' });
  data.tickets.push(ticket('t1', 'Écrire le parser', { projectId: 'p1', priority: 'high', due: '2026-11-18', description: 'Lexer puis AST', checklist: [{ id: 'c1', text: 'lexer', done: true }] }), ticket('t2', 'Écrire le parser', { status: 'done' }), ticket('t3', 'Gérer les pipes'));
  data.notes.push({ id: 'n1', title: 'Git', body: '<p>git status</p><p>git add -p</p>', format: 'html', pinned: false, updatedAt: '', tags: ['outils'] });
  data.events.push({ id: 'e0', title: 'TD', date: '2026-11-10', time: '09:30', duration: 60, kind: 'personal', location: '', color: '', series: '' }, { id: 'e1', title: 'TD', date: '2026-11-17', time: '09:30', duration: 60, kind: 'personal', location: 'Salle 2', color: '', series: '' });
  return data;
}
const ids = (list: { id: string }[]) => list.map(item => item.id);

describe('mentions and forced tools', () => {
  it('see what is being typed at the cursor', () => {
    expect(triggerAt('@mi', 3)).toEqual({ sign: '@', start: 0, query: 'mi' });
    expect(triggerAt('regarde @Mini sh', 16)).toEqual({ sign: '@', start: 8, query: 'Mini sh' });
    // A trailing space ends the search; an address or a second line is not a mention.
    expect(triggerAt('regarde @Mini ', 14)).toBeNull();
    expect(triggerAt('moi@exemple.org', 15)).toBeNull();
    expect(triggerAt('@\nsuite', 4)).toBeNull();
    expect(triggerAt('(@pa', 4)).toEqual({ sign: '@', start: 1, query: 'pa' });
    // "/" counts wherever it starts a word, not inside a path.
    expect(triggerAt('/web', 4)).toEqual({ sign: '/', start: 0, query: 'web' });
    expect(triggerAt('  /', 3)).toEqual({ sign: '/', start: 2, query: '' });
    expect(triggerAt('regarde sur internet /', 22)).toEqual({ sign: '/', start: 21, query: '' });
    expect(triggerAt('dis /web', 8)).toEqual({ sign: '/', start: 4, query: 'web' });
    expect(triggerAt('ligne\n/cal', 10)).toEqual({ sign: '/', start: 6, query: 'cal' });
    expect(triggerAt('ouvre src/main', 14)).toBeNull();
    expect(triggerAt('oui / non', 9)).toBeNull();
    expect(triggerAt('/web_search rust', 16)).toBeNull();
    expect(triggerAt('/Évé', 4)).toEqual({ sign: '/', start: 0, query: 'évé' });
    // The cursor in the middle of the text: only what is before it counts.
    expect(triggerAt('@mi et la suite', 3)).toEqual({ sign: '@', start: 0, query: 'mi' });
  });
  it('offer the items of the workspace, the most useful first', () => {
    const items = mentionItems(sample(), now);
    expect(searchMentions(items, 'mini').map(item => item.label)).toEqual(['Mini shell', 'Mini']);
    // An open ticket comes before a finished one of the same name; the event to come before the past one.
    expect(ids(searchMentions(items, 'PARSER'))).toEqual(['t1', 't2']);
    expect(ids(searchMentions(items, 'td'))).toEqual(['e1', 'e0']);
    expect(searchMentions(items, 'ecrire')[0]).toMatchObject({ kind: 'ticket', label: 'Écrire le parser', detail: 'À faire · Mini shell' });
    expect(searchMentions(items, 'zzz')).toEqual([]);
    // Nothing typed yet: some of each kind, then the views of the whole workspace, then the links.
    expect(searchMentions(items, '').map(item => item.kind)).toEqual(['project', 'project', 'ticket', 'ticket', 'ticket', 'note', 'event', 'event', 'view', 'view', 'view', 'view', 'view', 'view', 'link', 'link']);
    // A nearly empty workspace is shown whole: its only ticket, every link, and the views.
    const small = initialWorkspace();
    small.tickets.push({ id: 't', title: 'test', description: '', projectId: '', status: 'done', priority: 'medium', due: '', createdAt: '', color: '', labels: [], order: 0, checklist: [], comments: [], attachments: [] });
    const shown = searchMentions(mentionItems(small, now), '');
    expect(shown.map(item => item.kind)).toEqual(['ticket', 'view', 'view', 'view', 'view', 'view', 'view', 'link', 'link', 'link', 'link', 'link', 'link', 'link']);
    expect(shown.filter(item => item.kind === 'view').map(item => item.label)).toEqual(['Tous mes tickets', 'Mon agenda', 'Toutes mes notes', 'Tous mes projets', 'Ma scolarité', 'Mes rappels']);
    // The name of a kind lists everything of that kind.
    expect(searchMentions(items, 'lien').map(item => item.kind)).toEqual(Array(8).fill('link'));
    expect(searchMentions(items, 'tick').map(item => `${item.kind}:${item.label}`)).toEqual(['view:Tous mes tickets', 'ticket:Gérer les pipes', 'ticket:Écrire le parser', 'ticket:Écrire le parser']);
    expect(searchMentions(items, 'agenda').map(item => item.label)).toEqual(['Mon agenda']);
    expect(searchMentions(items, 'git').map(item => `${item.kind}:${item.label}`)).toEqual(['note:Git', 'link:GitHub']);
  });
  it('find the items a text names, by the longest name, picked ones first', () => {
    const items = mentionItems(sample(), now), text = 'compare @Mini shell et @Mini, puis @ecrire le parser (@Git, @Git)';
    expect(mentionsIn(text, items).map(item => `${item.kind}:${item.id}`)).toEqual(['project:p1', 'project:p2', 'ticket:t1', 'note:n1']);
    // Two tickets share a title: the one picked from the menu is the one meant.
    const finished = items.find(item => item.id === 't2')!;
    expect(ids(mentionsIn('@Écrire le parser', items, [finished]))).toEqual(['t2']);
    // A pick whose item no longer exists is forgotten.
    expect(ids(mentionsIn('@Écrire le parser', items.filter(item => item.id !== 't2'), [finished]))).toEqual(['t1']);
    expect(ids(mentionsIn('@Mini shellfish', items))).toEqual(['p2']);
    expect(mentionsIn('moi@Mini.org, @Inconnu et @', items)).toEqual([]);
    // A view of the workspace is named like an item; a file only counts once picked from the list.
    const file = { kind: 'file' as const, id: 'C:/projets/minishell|src/main.c', label: 'main.c', shown: 'Mini shell/src/main.c' };
    expect(mentionsIn('compare @mon agenda et @main.c', items).map(item => item.label)).toEqual(['Mon agenda']);
    expect(mentionsIn('compare @mon agenda et @main.c', items, [file]).map(item => `${item.kind}:${item.label}`)).toEqual(['view:Mon agenda', 'file:main.c']);
  });
  it('share each named item in full with the message', () => {
    const data = sample(), items = mentionItems(data, now), pick = (id: string) => items.find(item => item.id === id)!;
    expect(mentionContext(data, [pick('p1')])).toBe('Projet : Mini shell\nUn shell en C\nTickets :\n- [À faire] Écrire le parser: Lexer puis AST');
    expect(mentionContext(data, [pick('t1')])).toBe('Ticket : Écrire le parser [À faire] · priorité haute · projet Mini shell · échéance mercredi 18 novembre 2026\nDescription :\nLexer puis AST\nSous-tâches :\n- [x] lexer');
    expect(mentionContext(data, [pick('n1')])).toBe('Note : Git [outils]\ngit status\ngit add -p');
    expect(mentionContext(data, [pick('e1')])).toBe('Événement : TD\nmardi 17 novembre 2026 à 09:30, 60 min · Salle 2');
    expect(mentionContext(data, [items.find(item => item.label === 'GitHub')!])).toBe('Lien : GitHub\nhttps://github.com/');
    expect(mentionContext(data, [pick('t3'), { kind: 'note', id: 'absente' }, pick('e0')])).toBe('Ticket : Gérer les pipes [À faire] · priorité normale\n\nÉvénement : TD\nmardi 10 novembre 2026 à 09:30, 60 min');
    expect(mentionContext(data, [pick('p1'), pick('t1')], 60)).toBe(`${'Projet : Mini shell\nUn shell en C\nTickets :\n- [À faire] Écrire le parser: Lexer puis AST\n\nTicket : Écrire le parser'.slice(0, 60)}\n… (suite non partagée)`);
    // Whole views of the workspace, and files as they were read when picked.
    const view = (id: string) => mentionContext(data, [{ kind: 'view', id }], 9000, now);
    expect(view('tickets')).toBe('Tous les tickets (2 ouverts, 1 terminé) :\n- Écrire le parser [À faire] · priorité haute · projet Mini shell · échéance mercredi 18 novembre 2026\n- Gérer les pipes [À faire] · priorité normale\nTerminés : Écrire le parser');
    expect(view('agenda')).toBe('Agenda des 60 prochains jours :\n- mardi 17 novembre 2026 à 09:30, 60 min : TD · Salle 2');
    expect(view('notes')).toBe('Toutes les notes (1) :\n- Git [outils] — git status git add -p');
    expect(view('projects')).toBe('Tous les projets (2) :\n- Mini shell [en cours] · tickets : 1 ouvert, 0 terminé — Un shell en C\n- Mini [à explorer]');
    expect(view('grades')).toBe('Scolarité (Semestre 1) : aucun module enregistré.');
    const empty = initialWorkspace();
    expect(['tickets', 'agenda', 'notes', 'projects'].map(id => mentionContext(empty, [{ kind: 'view', id }], 9000, now))).toEqual(['Tous les tickets (0 ouvert, 0 terminé) : aucun ticket ouvert.', 'Agenda des 60 prochains jours : aucun événement prévu.', 'Toutes les notes (0) : aucune note.', 'Tous les projets (0) : aucun projet.']);
    expect(mentionContext(data, [{ kind: 'file', id: 'x', label: 'main.c', shown: 'Mini shell/src/main.c', content: 'int main(void) { return 0; }' }])).toBe('Fichier : Mini shell/src/main.c\nint main(void) { return 0; }');
    expect(mentionContext(data, [{ kind: 'file', id: 'x', label: 'image.png', shown: 'Mini shell/image.png' }])).toBe('Fichier : Mini shell/image.png (à lire avec read_file)');
    // The project joined under the field and the same project named with "@" are shared once.
    const shared = sharedContext(data, 'p1', [pick('p1'), pick('t1')]);
    expect(shared.startsWith(`${contextMarker}Projet : Mini shell\n`)).toBe(true);
    expect(shared.split('Projet : Mini shell').length).toBe(2);
    expect(shared).toContain('\n\nTicket : Écrire le parser [À faire]');
    expect(sharedContext(data, 'p2', [pick('n1')])).toBe(`${contextMarker}Projet : Mini\n\n\nNote : Git [outils]\ngit status\ngit add -p`);
    expect(sharedContext(data, '', [])).toBe('');
    expect(sharedContext(data, 'absent', [])).toBe('');
  });
  it('read the tool a message asks for', () => {
    const tools = ['web_search', 'get_time'];
    expect(forcedTool('/web_search dernière version de Rust', tools)).toEqual({ tool: 'web_search', rest: 'dernière version de Rust' });
    expect(forcedTool('  /get_time', tools)).toEqual({ tool: 'get_time', rest: '' });
    expect(forcedTool('/Get_Time\nmerci', tools)).toEqual({ tool: 'get_time', rest: 'merci' });
    // Anywhere in the message, as long as it starts a word; the message is read without it.
    expect(forcedTool('regarde aussi sur internet /web_search des idées de projet', tools)).toEqual({ tool: 'web_search', rest: 'regarde aussi sur internet des idées de projet' });
    expect(forcedTool('quelle heure ? /get_time', tools)).toEqual({ tool: 'get_time', rest: 'quelle heure ?' });
    expect(forcedTool('/inconnu puis /get_time', tools)).toEqual({ tool: 'get_time', rest: '/inconnu puis' });
    // Not a tool on offer, a path, or only the beginning of a name: plain text.
    for (const text of ['/inconnu x', 'ouvre src/get_time', '/web_searching x', '/ web_search', 'web_search', 'oui / non', '']) expect(forcedTool(text, tools), text).toBeNull();
    expect(forcedTool('/web_search x', [])).toBeNull();
    // In the menu, a tool is found by its name first, then by what it does.
    const list = [{ name: 'create_event', description: 'Ajoute un événement à l’agenda.' }, { name: 'web_search', description: 'Cherche sur internet.' }, { name: 'find_files', description: 'Cherche des fichiers par leur nom.' }, { name: 'read_page', description: 'Lit le texte d’une page web.' }];
    expect(searchTools(list, 'web').map(item => item.name)).toEqual(['web_search', 'read_page']);
    expect(searchTools(list, 'cherche').map(item => item.name)).toEqual(['web_search', 'find_files']);
    expect(searchTools(list, 'évé').map(item => item.name)).toEqual(['create_event']);
    expect(searchTools(list, '').length).toBe(4);
    expect(searchTools(list, 'zzz')).toEqual([]);
  });
});
