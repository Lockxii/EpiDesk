import { describe, expect, it } from 'vitest';
import { initialWorkspace } from './model';
import type { Agent, Workspace } from './model';
import { ARTIFACTS, contentFromAnswer, fileRoots, locate, parseDate, runTool, saveAwaited, supportsTools, toolDefinitions, toolsPrompt, toolStatus, usesTools } from './tools';
import type { AwaitedFile, FileApi, ToolContext } from './tools';
import { markdownToHtml } from './markdown';
import { wireHistory } from './chat';

const agent = (provider: Agent['provider'], extra: Partial<Agent> = {}): Agent => ({ id: 'a', name: 'Bonsai', provider, endpoint: 'http://127.0.0.1', model: 'm', system: '', color: '#ffffff', connection: 'api', thinking: false, folders: [], autoWrite: false, ...extra });
/** A workspace held in a variable, with fake files: what the tools change can be read back. */
function bench(options: { confirm?: boolean; autoWrite?: boolean } = {}) {
  let data: Workspace = initialWorkspace();
  const files = new Map<string, string>([['C:/projets/minishell/src/main.c', 'int main(void)\n{\n    return 0;\n}\n'], ['C:/docs/EpiDesk/plan.md', '# Plan']]);
  const asked: string[] = [];
  const api: FileApi = {
    list: async (root, relative) => [...files.keys()].filter(path => path.startsWith(`${root}/${relative}`.replace(/\/$/, '') + '/')).map(path => ({ name: path.slice(`${root}/${relative}`.replace(/\/$/, '').length + 1).split('/')[0], dir: false, size: files.get(path)!.length })),
    find: async (roots, query, content) => [...files.keys()].filter(path => roots.some(item => path.startsWith(item)) && (content ? files.get(path)! : path).toLowerCase().includes(query.toLowerCase())).map(path => { const root = roots.find(item => path.startsWith(item))!, at = content ? files.get(path)!.split('\n').findIndex(line => line.toLowerCase().includes(query.toLowerCase())) : -1; return { root, path: path.slice(root.length + 1), line: at < 0 ? null : at + 1, text: at < 0 ? null : files.get(path)!.split('\n')[at].trim() }; }),
    read: async (root, relative) => { const content = files.get(`${root}/${relative}`); if (content === undefined) throw new Error('Fichier introuvable'); return { content, truncated: false, size: content.length }; },
    write: async (root, relative, content) => { const created = !files.has(`${root}/${relative}`); files.set(`${root}/${relative}`, content); return { created, path: `${root}/${relative}` }; },
    edit: async (root, relative, find, replace) => { const path = `${root}/${relative}`, content = files.get(path); if (content === undefined || !content.includes(find)) throw new Error('Passage introuvable dans le fichier'); files.set(path, content.replace(find, replace)); return { path }; },
  };
  const context = (): ToolContext => ({ current: () => data, update: change => { data = change(data); }, agent: { name: 'Bonsai', autoWrite: !!options.autoWrite }, roots: fileRoots(data, { folders: [] }, 'C:/docs/EpiDesk'), confirm: async question => { asked.push(question.detail); return options.confirm ?? true; }, sanitize: html => html, files: api, now: () => new Date(2026, 10, 16, 9) });
  const call = (name: string, args: unknown) => runTool({ id: 'c', name, arguments: typeof args === 'string' ? args : JSON.stringify(args) }, context());
  return { call, files, asked, save: (awaited: AwaitedFile, answer: string) => saveAwaited(awaited, answer, context()), get data() { return data; }, set(change: (data: Workspace) => void) { change(data); } };
}

describe('agent tools', () => {
  it('are on by default for the local model only, and never for Claude’s API or account connections', () => {
    expect(usesTools(agent('local'))).toBe(true);
    expect(usesTools(agent('ollama'))).toBe(false);
    expect(usesTools(agent('ollama', { tools: true }))).toBe(true);
    expect(usesTools(agent('local', { tools: false }))).toBe(false);
    expect(supportsTools(agent('anthropic'))).toBe(false);
    expect(usesTools(agent('anthropic', { tools: true }))).toBe(false);
    expect(usesTools(agent('openai', { tools: true, connection: 'account' }))).toBe(false);
  });
  it('describe the board’s own statuses and only offer file tools when folders are reachable', () => {
    const data = initialWorkspace();
    const names = (files: boolean) => toolDefinitions(data, files).map(item => item.function.name);
    expect(names(false)).toEqual(['create_project', 'update_project', 'create_ticket', 'update_ticket', 'create_note', 'read_note', 'update_note', 'create_event', 'update_event', 'add_link', 'search_workspace']);
    expect(names(true).slice(11)).toEqual(['list_files', 'find_files', 'read_file', 'write_file', 'edit_file', 'create_artifact']);
    const ticket = toolDefinitions(data, false)[2].function.parameters as unknown as { properties: { status: { enum: string[] } } };
    expect(ticket.properties.status.enum).toEqual(['À faire', 'En cours', 'En revue', 'Bloqué', 'Terminé']);
    expect(toolsPrompt([])).not.toContain('Fichiers');
    expect(toolsPrompt([])).toContain('ne calcule jamais une date toi-même');
    expect(toolsPrompt([{ alias: ARTIFACTS, path: 'C:/docs/EpiDesk' }, { alias: 'Mini shell', path: 'C:/projets/minishell' }])).toContain('Artefacts ; Mini shell');
    expect(JSON.stringify(toolDefinitions(data, true)).length).toBeLessThan(8000);
  });
  it('create a project, then tickets in it, and finish one', async () => {
    const test = bench();
    expect((await test.call('create_project', { name: 'Mini shell', tags: ['C'], status: 'en cours', due: '2027-02-20' })).result).toBe('Projet « Mini shell » créé.');
    expect(test.data.projects.map(project => `${project.name}:${project.status}:${project.due}:${project.tags}`)).toEqual(['Mini shell:active:2027-02-20:C']);
    expect((await test.call('create_project', { name: 'mini  SHELL' })).step).toMatchObject({ ok: false, label: 'Un projet « mini  SHELL » existe déjà.' });
    const created = await test.call('create_ticket', { title: 'Écrire le parser', project: 'mini shell', priority: 'haute', checklist: ['lexer', 'AST'] });
    expect(created.step).toEqual({ tool: 'create_ticket', label: 'Ticket créé : Écrire le parser', ok: true, root: undefined, path: undefined, args: '{"title":"Écrire le parser","project":"mini shell","priority":"haute","checklist":["lexer","AST"]}', result: 'Ticket « Écrire le parser » créé dans le projet « Mini shell » (À faire, priorité haute).' });
    expect(test.data.tickets[0]).toMatchObject({ title: 'Écrire le parser', projectId: test.data.projects[0].id, status: 'todo', priority: 'high' });
    expect(test.data.tickets[0].checklist.map(item => item.text)).toEqual(['lexer', 'AST']);
    expect((await test.call('create_ticket', { title: 'Rendre', due: '2026-11-20' })).result).toBe('Ticket « Rendre » créé (À faire, priorité normale, échéance vendredi 20 novembre).');
    const finished = await test.call('update_ticket', { ticket: 'ecrire le parser', status: 'Terminé', comment: 'Fait pendant la séance.' });
    expect(finished.step.label).toBe('Ticket terminé : Écrire le parser');
    expect(test.data.tickets[0]).toMatchObject({ status: 'done' });
    expect(test.data.tickets[0].comments[0]).toMatchObject({ body: 'Fait pendant la séance.', author: 'Bonsai' });
  });
  it('explain what went wrong so the model can correct itself', async () => {
    const test = bench();
    await test.call('create_ticket', { title: 'Gérer les pipes' }); await test.call('create_ticket', { title: 'Gérer les signaux' });
    expect((await test.call('update_ticket', { ticket: 'Gérer', status: 'Terminé' })).result).toBe('Erreur : Plusieurs tickets correspondent à « Gérer » : « Gérer les pipes », « Gérer les signaux ». Précise lequel.');
    expect((await test.call('update_ticket', { ticket: 'Inconnu' })).result).toContain('Aucun ticket nommé « Inconnu ». Existants : « Gérer les pipes », « Gérer les signaux ».');
    expect((await test.call('update_ticket', { ticket: 'Gérer les pipes', status: 'Archivé' })).result).toContain('Statut inconnu « Archivé ». Statuts : « À faire »');
    expect((await test.call('create_ticket', { title: 'X', project: 'Fantôme' })).result).toContain('Aucun projet nommé « Fantôme »');
    expect((await test.call('create_event', { title: 'Cours', date: 'bientôt', time: '10:00' })).result).toBe('Erreur : La date « bientôt » n’est pas comprise : donne AAAA-MM-JJ, ou un mot comme « demain », « vendredi », « lundi prochain », « 5 décembre ».');
    expect((await test.call('create_project', '{"name": ')).result).toBe('Erreur : Arguments illisibles (JSON invalide).');
    expect((await test.call('delete_everything', {})).result).toBe('Erreur : Outil inconnu « delete_everything ».');
    expect(test.data.tickets.length).toBe(2);
  });
  it('write notes from Markdown, read them back and add to them', async () => {
    const test = bench();
    await test.call('create_note', { title: 'Git', content: '# Commandes\n\n- `git status`\n- **git bisect**', tags: ['outils'] });
    expect(test.data.notes[0]).toMatchObject({ title: 'Git', format: 'html', tags: ['outils'], body: '<h1>Commandes</h1><ul><li><code>git status</code></li><li><b>git bisect</b></li></ul>' });
    expect((await test.call('read_note', { title: 'git' })).result).toBe('Note « Git » :\nCommandes\ngit status\ngit bisect');
    await test.call('update_note', { title: 'Git', content: 'Voir aussi `git log`.' });
    expect(test.data.notes[0].body.endsWith('<p>Voir aussi <code>git log</code>.</p>')).toBe(true);
    await test.call('update_note', { title: 'Git', content: 'Tout neuf', mode: 'remplacer' });
    expect(test.data.notes[0].body).toBe('<p>Tout neuf</p>');
    expect(markdownToHtml('<script>alert(1)</script> & "x"')).toBe('<p>&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;x&quot;</p>');
  });
  it('add events with flexible hours', async () => {
    const test = bench();
    expect((await test.call('create_event', { title: 'Révision de C', date: '2026-11-17', time: '18h', duration: 60 })).step.label).toBe('Événement ajouté : Révision de C, mardi 17 novembre à 18:00');
    await test.call('create_event', { title: 'TD', date: '2026-11-18', time: '9:30' });
    expect(test.data.events.map(event => `${event.time}/${event.duration}`)).toEqual(['18:00/60', '09:30/60']);
    expect((await test.call('create_event', { title: 'Nuit', date: '2026-11-18', time: '25h' })).result).toBe('Erreur : L’heure doit être au format HH:MM.');
  });
  it('work dates out from the user’s own words', async () => {
    const monday = new Date(2026, 10, 16, 23, 30), day = (text: string) => parseDate(text, monday);
    expect(['aujourd’hui', 'demain', 'Après-demain', 'vendredi', 'lundi', 'lundi prochain', 'dimanche', 'mardi en huit', 'dans 3 jours', 'dans 2 semaines'].map(day))
      .toEqual(['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-20', '2026-11-23', '2026-11-23', '2026-11-22', '2026-11-24', '2026-11-19', '2026-11-30']);
    expect(['5 décembre', 'le 1er décembre', 'vendredi 20 novembre', '3 janvier', '15 novembre', '15 novembre 2026', '31/12', '05/01', '24/12/2027', '2026-12-05'].map(day))
      .toEqual(['2026-12-05', '2026-12-01', '2026-11-20', '2027-01-03', '2027-11-15', '2026-11-15', '2026-12-31', '2027-01-05', '2027-12-24', '2026-12-05']);
    expect(['2026-02-30', '31 février', 'bientôt', 'la semaine prochaine', ''].map(day)).toEqual([null, null, null, null, null]);
    const test = bench();
    expect((await test.call('create_event', { title: 'Point projet', date: 'lundi prochain', time: '14h' })).step.label).toBe('Événement ajouté : Point projet, lundi 23 novembre à 14:00');
    expect((await test.call('create_ticket', { title: 'Tests du parser', due: 'vendredi' })).result).toBe('Ticket « Tests du parser » créé (À faire, priorité normale, échéance vendredi 20 novembre).');
    await test.call('update_event', { event: 'Point projet', date: 'demain' });
    expect(test.data.events[0].date).toBe('2026-11-17');
  });
  it('move an event, the next one of a series unless a date is given', async () => {
    const test = bench();
    for (const date of ['2020-01-06', '2999-01-07', '2999-01-14']) await test.call('create_event', { title: 'Cours de C', date, time: '10:00', location: 'Salle 2' });
    expect((await test.call('update_event', { event: 'cours de c', time: '14h', duration: 90 })).step.label).toBe('Événement modifié : Cours de C, lundi 7 janvier à 14:00');
    await test.call('update_event', { event: 'Cours de C', on: '2999-01-14', date: '2999-01-15', location: '' });
    expect(test.data.events.map(event => `${event.date} ${event.time} ${event.duration} ${event.location}`)).toEqual(['2020-01-06 10:00 60 Salle 2', '2999-01-07 14:00 90 Salle 2', '2999-01-15 10:00 60 ']);
    expect((await test.call('update_event', { event: 'Piscine' })).result).toContain('Aucun événement nommé « Piscine »');
  });
  it('save links and search the whole workspace, finished tickets included', async () => {
    const test = bench();
    expect((await test.call('add_link', { name: 'Doc Tauri', url: 'https://tauri.app/start/', note: 'Guide' })).step.label).toBe('Lien ajouté : Doc Tauri');
    expect((await test.call('add_link', { name: 'Encore', url: 'https://tauri.app/start' })).result).toBe('Erreur : Ce lien est déjà enregistré.');
    expect((await test.call('add_link', { name: 'Script', url: 'javascript:alert(1)' })).result).toBe('Erreur : Indique une adresse complète commençant par https://.');
    expect(test.data.resources.filter(link => link.name === 'Doc Tauri').map(link => `${link.url} ${link.category} ${link.note}`)).toEqual(['https://tauri.app/start/ dev Guide']);
    await test.call('create_ticket', { title: 'Lire la doc Tauri', status: 'Terminé' });
    await test.call('create_note', { title: 'Fenêtres', content: 'Dans **Tauri**, une fenêtre est une WebView.' });
    await test.call('create_event', { title: 'Atelier tauri', date: '2026-12-01', time: '10:00' });
    const found = (await test.call('search_workspace', { query: 'TAURI' })).result.split('\n');
    expect(found[0]).toBe('4 résultats pour « TAURI » :');
    expect(found.slice(1)).toEqual(['- Ticket « Lire la doc Tauri » [Terminé]', '- Note « Fenêtres » — Dans Tauri, une fenêtre est une WebView.', '- Événement « Atelier tauri » le 2026-12-01 à 10:00', '- Lien « Doc Tauri » : https://tauri.app/start/']);
    expect((await test.call('search_workspace', { query: 'kubernetes' })).result).toBe('Rien trouvé pour « kubernetes » dans l’espace EpiDesk.');
  });
  it('reach files only inside the allowed folders, by folder name', async () => {
    const test = bench();
    test.set(data => { data.projects.push({ id: 'p', name: 'Mini shell', description: '', color: '#013AFB', icon: 'code', iconMode: 'auto', status: 'active', due: '', tags: [], repo: '', folder: 'C:/projets/minishell', createdAt: '' }); });
    const roots = fileRoots(test.data, { folders: ['D:/cours/algo', 'C:/projets/minishell'] }, 'C:/docs/EpiDesk');
    expect(roots.map(root => root.alias)).toEqual([ARTIFACTS, 'Mini shell', 'algo']);
    expect(locate('Mini shell/src/main.c', roots)).toEqual({ root: roots[1], relative: 'src/main.c' });
    expect(locate('mini shell\\src\\main.c', roots).relative).toBe('src/main.c');
    expect(locate('C:\\projets\\minishell\\src\\main.c', roots)).toEqual({ root: roots[1], relative: 'src/main.c' });
    expect(() => locate('C:/Windows/system.ini', roots)).toThrow(/Dossier inconnu/);
    expect((await test.call('list_files', {})).result).toBe('Dossiers accessibles :\n- Artefacts\n- Mini shell');
    expect((await test.call('read_file', { path: 'Mini shell/src/main.c' })).result).toContain('int main(void)');
    expect((await test.call('find_files', { query: 'main' })).result).toBe('1 résultat pour « main » :\n- Mini shell/src/main.c');
    // No file is named that way: the search goes on inside the files.
    expect((await test.call('find_files', { query: 'return 0' })).result).toBe('1 résultat pour « return 0 » :\n- Mini shell/src/main.c:3: return 0;');
    expect((await test.call('find_files', { query: 'introuvable' })).result).toBe('Aucun fichier trouvé pour « introuvable ».');
    expect((await test.call('read_file', { path: 'Secret/x.txt' })).result).toContain('Dossier inconnu « Secret ». Dossiers accessibles : Artefacts, Mini shell.');
  });
  it('ask before changing a project file, and respect a refusal', async () => {
    const refused = bench({ confirm: false });
    refused.set(data => { data.projects.push({ id: 'p', name: 'Mini shell', description: '', color: '#013AFB', icon: 'code', iconMode: 'auto', status: 'active', due: '', tags: [], repo: '', folder: 'C:/projets/minishell', createdAt: '' }); });
    const result = await refused.call('edit_file', { path: 'Mini shell/src/main.c', find: 'return 0;', replace: 'return 1;' });
    expect(result.result).toBe('Erreur : Refusé par l’utilisateur : le fichier n’a pas été modifié.');
    expect(refused.asked).toEqual(['Mini shell/src/main.c']);
    expect(refused.files.get('C:/projets/minishell/src/main.c')).toContain('return 0;');
    const allowed = bench({ autoWrite: true });
    allowed.set(data => { data.projects.push({ id: 'p', name: 'Mini shell', description: '', color: '#013AFB', icon: 'code', iconMode: 'auto', status: 'active', due: '', tags: [], repo: '', folder: 'C:/projets/minishell', createdAt: '' }); });
    expect((await allowed.call('edit_file', { path: 'Mini shell/src/main.c', find: 'return 0;', replace: 'return 1;' })).step).toMatchObject({ ok: true, label: 'Fichier modifié : Mini shell/src/main.c', root: 'C:/projets/minishell', path: 'src/main.c' });
    expect(allowed.asked).toEqual([]);
    expect(allowed.files.get('C:/projets/minishell/src/main.c')).toContain('return 1;');
  });
  it('save artifacts without asking and without replacing an earlier one', async () => {
    const test = bench({ confirm: false });
    const first = await test.call('create_artifact', { name: 'plan.md', content: '# Nouveau plan' });
    expect(first.step).toMatchObject({ ok: true, label: 'Artefact créé : plan-2.md', root: 'C:/docs/EpiDesk', path: 'plan-2.md' });
    expect(test.files.get('C:/docs/EpiDesk/plan.md')).toBe('# Plan');
    expect((await test.call('create_artifact', { name: '../../evil/fiche', content: 'x' })).step.path).toBe('fiche.md');
    expect(test.asked).toEqual([]);
  });
  it('take the content of a whole file from the next answer, not from the tool call', async () => {
    const test = bench({ confirm: false });
    // The call only names the file; the result asks for its content.
    const announced = await test.call('create_artifact', { name: 'plan.md' });
    expect(announced.result).toBe('Écris maintenant le contenu complet du fichier « Artefacts/plan-2.md » dans ta réponse, et rien d’autre : ta réponse sera enregistrée telle quelle dans ce fichier.');
    expect(announced.awaiting).toMatchObject({ tool: 'create_artifact', relative: 'plan-2.md', args: '{"name":"plan-2.md"}' });
    expect(test.files.has('C:/docs/EpiDesk/plan-2.md')).toBe(false);
    const saved = await test.save(announced.awaiting!, 'Voici le plan :\n\n```markdown\n# Plan\n\n```bash\nls | wc -l\n```\n```\n');
    expect(saved.step).toEqual({ tool: 'create_artifact', label: 'Artefact créé : plan-2.md', ok: true, root: 'C:/docs/EpiDesk', path: 'plan-2.md', args: '{"name":"plan-2.md"}', result: 'Fichier enregistré : Artefacts/plan-2.md.' });
    expect(test.files.get('C:/docs/EpiDesk/plan-2.md')).toBe('# Plan\n\n```bash\nls | wc -l\n```\n');
    expect((await test.save(announced.awaiting!, '  ')).step).toMatchObject({ ok: false, label: 'Le contenu de « Artefacts/plan-2.md » n’a pas été écrit.' });
    // In a project folder the content is shown before anything is written, and a refusal writes nothing.
    test.set(data => { data.projects.push({ id: 'p', name: 'Mini shell', description: '', color: '#013AFB', icon: 'code', iconMode: 'auto', status: 'active', due: '', tags: [], repo: '', folder: 'C:/projets/minishell', createdAt: '' }); });
    const file = await test.call('write_file', { path: 'Mini shell/src/lexer.c' });
    expect(file.awaiting).toMatchObject({ tool: 'write_file', shown: 'Mini shell/src/lexer.c', relative: 'src/lexer.c' });
    expect((await test.save(file.awaiting!, '```c\nint lex(void);\n```')).step).toMatchObject({ ok: false, label: 'Refusé par l’utilisateur : le fichier n’a pas été écrit.' });
    expect(test.asked).toEqual(['Mini shell/src/lexer.c']);
    expect(test.files.has('C:/projets/minishell/src/lexer.c')).toBe(false);
    const allowed = bench({ autoWrite: true });
    allowed.set(data => { data.projects.push({ id: 'p', name: 'Mini shell', description: '', color: '#013AFB', icon: 'code', iconMode: 'auto', status: 'active', due: '', tags: [], repo: '', folder: 'C:/projets/minishell', createdAt: '' }); });
    const again = await allowed.call('write_file', { path: 'Mini shell/src/lexer.c' });
    expect((await allowed.save(again.awaiting!, 'Voici le fichier :\n\n```c\nint lex(void);\n```\n\nDis-moi si tu veux la suite.')).step.label).toBe('Fichier créé : Mini shell/src/lexer.c');
    expect(allowed.files.get('C:/projets/minishell/src/lexer.c')).toBe('int lex(void);\n');
  });
  it('find the file inside an answer', () => {
    expect(contentFromAnswer('script.py', '```python\nprint("a")\n```')).toBe('print("a")\n');
    expect(contentFromAnswer('script.py', 'print("a")')).toBe('print("a")\n');
    expect(contentFromAnswer('main.c', 'Un essai :\n```c\nint a;\n```\nPuis le fichier :\n```c\nint a;\nint b;\n```')).toBe('int a;\nint b;\n');
    expect(contentFromAnswer('fiche.md', '# Titre\n\nTexte.\r\n')).toBe('# Titre\n\nTexte.\n');
    // A document that starts and ends with its own code blocks is not unwrapped.
    expect(contentFromAnswer('fiche.md', '```bash\nls\n```\n\nTexte\n\n```c\nint a;\n```')).toBe('```bash\nls\n```\n\nTexte\n\n```c\nint a;\n```\n');
    expect(contentFromAnswer('notes.txt', '```\nligne 1\nligne 2\n```')).toBe('ligne 1\nligne 2\n');
    expect(contentFromAnswer('fiche.md', 'Voici :\n```Markdown\n# A\n```\nBonne révision !')).toBe('# A\n');
    expect(contentFromAnswer('LISEZMOI', 'Texte simple')).toBe('Texte simple\n');
    // An introducing line and the rules around the document stay out of the file.
    expect(contentFromAnswer('fiche.md', 'Voici la fiche de révision :\n\n---\n\n# Pipes\n\nUn pipe relie deux commandes.\n\n---\n')).toBe('# Pipes\n\nUn pipe relie deux commandes.\n');
    expect(contentFromAnswer('fiche.md', 'Les pipes :\n\n- un\n- deux')).toBe('Les pipes :\n\n- un\n- deux\n');
  });
  it('show earlier actions again to the model as the tool calls they were', async () => {
    const test = bench();
    const made = await test.call('create_project', { name: 'Portfolio' }), failed = await test.call('create_ticket', {});
    const artifact = await test.call('create_artifact', { name: 'fiche.md', content: 'x'.repeat(500) });
    // A long text is kept as its size only.
    expect(artifact.step.args).toBe('{"name":"fiche.md","content":"(texte de 500 caractères)"}');
    const history = [{ id: '1', role: 'user' as const, content: 'Crée le projet', at: '' }, { id: '2', role: 'assistant' as const, content: 'C’est fait.', at: '', steps: [made.step, failed.step, { tool: 'old', label: 'Ancienne action sans détail', ok: true }] }, { id: '3', role: 'user' as const, content: 'Encore', at: '' }];
    expect(wireHistory(history, true)).toEqual([
      { role: 'user', content: 'Crée le projet' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'h1_0', type: 'function', function: { name: 'create_project', arguments: '{"name":"Portfolio"}' } }, { id: 'h1_1', type: 'function', function: { name: 'create_ticket', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'h1_0', content: 'Projet « Portfolio » créé.' },
      { role: 'tool', tool_call_id: 'h1_1', content: 'Erreur : Indique le titre du ticket.' },
      { role: 'assistant', content: 'C’est fait.' },
      { role: 'user', content: 'Encore' },
    ]);
    // Without tools for this request, only the text travels.
    expect(wireHistory(history)).toEqual([{ role: 'user', content: 'Crée le projet' }, { role: 'assistant', content: 'C’est fait.' }, { role: 'user', content: 'Encore' }]);
    expect(toolStatus('create_artifact', 0)).toBe('Rédige un document…');
    expect(toolStatus('create_artifact', 2400)).toMatch(/^Rédige un document… 2\s400 caractères$/);
    expect(toolStatus('inconnu', 10)).toBe('Prépare une action…');
  });
});
