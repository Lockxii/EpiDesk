import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { initialWorkspace, now, uid } from '../src/model';
import type { Workspace } from '../src/model';

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('epidesk-workspace') || '{}') as Workspace);
async function open(page: Page, change: (data: Workspace) => void = () => {}) {
  const data = initialWorkspace(); change(data);
  await page.addInitScript(value => { if (!localStorage.getItem('epidesk-workspace')) localStorage.setItem('epidesk-workspace', JSON.stringify(value)); }, data);
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Outils' })).toBeVisible();
  return data;
}
const ticket = (title: string) => ({ id: uid(), title, description: '', projectId: '', status: 'todo', priority: 'medium', due: '', createdAt: now(), color: '', labels: [], order: 0, checklist: [], comments: [], attachments: [] });

test('search reaches notes, events, links and conversations', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await open(page, data => {
    data.notes.push({ id: 'note-a', title: 'Recette secrète', body: '<p>Un ingrédient mystère</p>', format: 'html', pinned: false, updatedAt: now(), tags: ['cuisine'] }, { id: 'note-b', title: 'Autre note', body: '', format: 'html', pinned: false, updatedAt: now(), tags: [] });
    data.events.push({ id: 'event-a', title: 'Soutenance finale', date: '2027-03-12', time: '14:00', duration: 60, kind: 'campus', location: 'Amphi', color: '', series: '' });
    data.agents.push({ id: 'agent-a', name: 'Mentor', provider: 'ollama', endpoint: 'http://localhost:11434/v1', model: 'm', system: '', color: '#ffffff', connection: 'api', thinking: false });
    data.conversations.push({ id: 'conv-a', agentId: 'agent-a', title: 'Pointeurs en C', messages: [{ id: 'm1', role: 'user', content: 'Explique les pointeurs', at: now() }], updatedAt: now() });
  });
  // A closed window leaves a fading copy of itself for a moment (hidden from assistive tools): the field is looked for in the live dialog.
  const search = async (text: string) => { await page.keyboard.press('Control+k'); await page.getByRole('dialog', { name: 'Rechercher' }).getByLabel('Rechercher une action').fill(text); };
  // A word that only appears inside the note body.
  await search('mystère');
  await expect(page.locator('.palette-list>button')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Titre de la note')).toHaveValue('Recette secrète');
  await search('soutenance');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Modifier l’événement', exact: true }).getByLabel('Événement', { exact: true })).toHaveValue('Soutenance finale');
  await page.keyboard.press('Escape');
  await search('pointeurs');
  await page.keyboard.press('Enter');
  await expect(page.locator('.agent-message-text')).toHaveText('Explique les pointeurs');
  await search('MDN');
  await expect(page.locator('.palette-list>button').first()).toContainText('Lien');
  expect(errors).toEqual([]);
});

test('deleting a ticket, a note or an event can be undone', async ({ page }) => {
  await open(page, data => {
    data.tickets.push(ticket('Ticket à garder'));
    data.notes.push({ id: 'note-a', title: 'Note à garder', body: '<p>texte</p>', format: 'html', pinned: false, updatedAt: now(), tags: [] });
    data.events.push(...['2027-02-01', '2027-02-08', '2027-02-15'].map((date, index) => ({ id: `event-${index}`, title: 'Cours', date, time: '10:00', duration: 60, kind: 'campus' as const, location: '', color: '', series: 'serie-1' })));
  });
  await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('button', { name: 'Tickets', exact: true }).click();
  await page.getByRole('button', { name: 'Ouvrir Ticket à garder' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Supprimer…' }).click();
  await page.getByRole('dialog', { name: 'Supprimer ce ticket ?' }).getByRole('button', { name: 'Confirmer', exact: true }).click();
  await expect.poll(async () => (await saved(page)).tickets.length).toBe(0);
  await page.locator('.toast').filter({ hasText: 'Ticket supprimé' }).getByRole('button', { name: 'Annuler', exact: true }).click();
  await expect.poll(async () => (await saved(page)).tickets.map(item => item.title)).toEqual(['Ticket à garder']);
  await expect(page.getByRole('button', { name: 'Ouvrir Ticket à garder' })).toBeVisible();

  await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('button', { name: 'Notes', exact: true }).click();
  await page.getByRole('button', { name: 'Supprimer la note', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Confirmer', exact: true }).click();
  await expect.poll(async () => (await saved(page)).notes.length).toBe(0);
  await page.locator('.toast').filter({ hasText: 'Note supprimée' }).getByRole('button', { name: 'Annuler', exact: true }).click();
  await expect.poll(async () => (await saved(page)).notes.map(item => item.title)).toEqual(['Note à garder']);
  await expect(page.getByLabel('Titre de la note')).toHaveValue('Note à garder');

  // A whole series goes at once, and comes back at once.
  await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('button', { name: 'Agenda', exact: true }).click();
  await page.getByLabel('Rechercher un événement').fill('Cours');
  await page.locator('.agenda-search-results-v3>button').first().click();
  await page.getByRole('button', { name: 'Supprimer l’événement', exact: true }).click();
  await page.getByRole('dialog', { name: 'Supprimer cet événement ?', exact: true }).getByRole('button', { name: 'Toute la série (3)', exact: true }).click();
  await expect.poll(async () => (await saved(page)).events.length).toBe(0);
  await page.locator('.toast').filter({ hasText: '3 événements supprimés' }).getByRole('button', { name: 'Annuler', exact: true }).click();
  await expect.poll(async () => (await saved(page)).events.length).toBe(3);
});

test('calendar files are imported once and repeats offer several frequencies', async ({ page }) => {
  await open(page);
  await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('button', { name: 'Agenda', exact: true }).click();
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'SUMMARY:TD de C', 'LOCATION:Salle 2', 'DTSTART:20270201T100000', 'DTEND:20270201T113000', 'RRULE:FREQ=WEEKLY;COUNT=3', 'END:VEVENT', 'BEGIN:VEVENT', 'SUMMARY:Rendu projet', 'DTSTART;VALUE=DATE:20270210', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const file = { name: 'planning.ics', mimeType: 'text/calendar', buffer: Buffer.from(ics) };
  await page.getByLabel('Fichier de calendrier à importer').setInputFiles(file);
  await expect(page.locator('.toast').filter({ hasText: '4 événements importés' })).toBeVisible();
  await expect.poll(async () => (await saved(page)).events.map(event => `${event.date} ${event.time} ${event.duration} ${event.title}`).sort()).toEqual(['2027-02-01 10:00 90 TD de C', '2027-02-08 10:00 90 TD de C', '2027-02-10 00:00 1440 Rendu projet', '2027-02-15 10:00 90 TD de C']);
  expect(new Set((await saved(page)).events.filter(event => event.title === 'TD de C').map(event => event.series)).size).toBe(1);
  // The same file again adds nothing.
  await page.getByLabel('Fichier de calendrier à importer').setInputFiles(file);
  await expect(page.locator('.toast').filter({ hasText: 'déjà dans ton agenda' })).toBeVisible();
  expect((await saved(page)).events.length).toBe(4);

  await page.getByRole('button', { name: 'Nouvel événement', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Nouvel événement', exact: true });
  await dialog.getByLabel('Événement', { exact: true }).fill('Révision');
  await dialog.getByRole('switch', { name: 'Chaque semaine' }).check();
  await dialog.getByRole('combobox', { name: 'Fréquence', exact: true }).click();
  await page.getByRole('option', { name: 'Chaque jour', exact: true }).click();
  await expect(dialog.getByRole('switch', { name: 'Chaque jour' })).toBeChecked();
  await expect(dialog.getByText('29 créneaux', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Créer 29 créneaux', exact: true }).click();
  await expect.poll(async () => (await saved(page)).events.filter(event => event.title === 'Révision').length).toBe(29);
  const repeated = (await saved(page)).events.filter(event => event.title === 'Révision');
  expect(new Set(repeated.map(event => event.series)).size).toBe(1);
  expect(repeated[0].series).not.toBe('');
});

test('notes have tags that filter the list and survive a reload', async ({ page }) => {
  await open(page, data => { data.notes.push({ id: 'note-b', title: 'Sans étiquette', body: '', format: 'html', pinned: false, updatedAt: '2026-01-01T10:00:00.000Z', tags: [] }); });
  await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('button', { name: 'Notes', exact: true }).click();
  await page.getByRole('button', { name: 'Nouvelle note', exact: true }).click();
  await page.getByLabel('Titre de la note').fill('Commandes shell');
  const input = page.getByLabel('Ajouter une étiquette à la note');
  await input.fill('linux'); await input.press('Enter');
  await input.fill('#outils'); await input.press('Enter');
  await expect.poll(async () => (await saved(page)).notes.find(note => note.title === 'Commandes shell')?.tags).toEqual(['linux', 'outils']);
  const filter = page.getByRole('group', { name: 'Filtrer par étiquette' });
  await filter.getByRole('button', { name: 'linux', exact: true }).click();
  await expect(page.locator('.note-v3-card')).toHaveCount(1);
  await expect(page.locator('.note-v3-card')).toContainText('Commandes shell');
  await filter.getByRole('button', { name: 'Toutes', exact: true }).click();
  await expect(page.locator('.note-v3-card')).toHaveCount(2);
  await page.getByRole('button', { name: 'Retirer l’étiquette linux' }).click();
  await expect.poll(async () => (await saved(page)).notes.find(note => note.title === 'Commandes shell')?.tags).toEqual(['outils']);
  await page.reload();
  await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('button', { name: 'Notes', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Filtrer par étiquette' }).getByRole('button', { name: 'outils', exact: true })).toBeVisible();
});

test('assistant answers render as Markdown without ever becoming HTML', async ({ page }) => {
  const answer = '## Plan\n\n- un\n- **deux**\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n```c\nint x = 1;\n```\n\nVoir [la doc](https://example.com/doc) <img src=x onerror="window.chatAttack=1"><script>window.chatAttack=1</script>';
  await open(page, data => {
    data.agents.push({ id: 'agent-a', name: 'Mentor', provider: 'ollama', endpoint: 'http://localhost:11434/v1', model: 'm', system: '', color: '#ffffff', connection: 'api', thinking: false });
    data.conversations.push({ id: 'conv-a', agentId: 'agent-a', title: 'Markdown', messages: [{ id: 'm1', role: 'user', content: '**pas du gras** côté utilisateur', at: now() }, { id: 'm2', role: 'assistant', content: answer, at: now() }], updatedAt: now() });
  });
  await page.getByRole('navigation', { name: 'Outils' }).getByRole('button', { name: 'Agents', exact: true }).click();
  await page.locator('.agent-history-item > button').first().click();
  const markdown = page.locator('.agent-markdown');
  await expect(markdown.locator('h4')).toHaveText('Plan');
  await expect(markdown.locator('li')).toHaveCount(2);
  await expect(markdown.locator('li strong')).toHaveText('deux');
  await expect(markdown.locator('td')).toHaveCount(2);
  await expect(markdown.locator('.agent-code pre')).toHaveText('int x = 1;');
  await expect(markdown.locator('a')).toHaveText('la doc');
  await expect(markdown.locator('img,script')).toHaveCount(0);
  await expect(markdown).toContainText('<script>window.chatAttack=1</script>');
  expect(await page.evaluate(() => 'chatAttack' in window)).toBe(false);
  // What the user typed is shown exactly as typed.
  await expect(page.locator('.agent-message.user .agent-message-text')).toHaveText('**pas du gras** côté utilisateur');
  await expect(page.locator('.agent-message.user strong')).toHaveCount(0);
});

test('quick chat opens over any page and a local agent can be set up', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await open(page);
  await page.keyboard.press('Control+j');
  const panel = page.getByRole('dialog', { name: 'Chat rapide' });
  await expect(panel).toContainText('Aucun agent');
  await panel.getByRole('button', { name: 'Ajouter un agent' }).click();
  await expect(panel).toHaveCount(0);
  await page.locator('.agent-provider-card').filter({ hasText: 'Local' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nouvel agent' });
  await expect(dialog.getByLabel('Nom', { exact: true })).toHaveValue('Bonsai');
  await expect(dialog).toContainText('Le modèle local fonctionne dans l’application de bureau.');
  await expect(dialog.getByLabel('Adresse API', { exact: true })).toHaveCount(0);
  await dialog.getByRole('slider', { name: 'Niveau de réflexion' }).fill('3');
  await expect(dialog).toContainText('Jusqu’à une minute de raisonnement.');
  await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect.poll(async () => (await saved(page)).agents.map(agent => `${agent.provider}:${agent.thinking}:${agent.effort}`)).toEqual(['local:true:high']);
  // From another page, the panel talks to that agent.
  await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('button', { name: 'Accueil', exact: true }).click();
  await page.getByRole('button', { name: 'Chat rapide', exact: true }).click();
  await expect(panel).toContainText('Bonsai');
  await panel.getByLabel('Message à l’agent').fill('Bonjour');
  await panel.getByLabel('Message à l’agent').press('Enter');
  // No model chosen yet: the panel hands over to the Agents page instead of sending.
  await expect(page.locator('.toast').filter({ hasText: 'Choisis un modèle pour cet agent' })).toBeVisible();
  await expect(panel).toHaveCount(0);
  await expect(page.locator('.agent-chat-head')).toContainText('Bonsai');
  await page.keyboard.press('Control+j');
  await expect(page.getByRole('dialog', { name: 'Chat rapide' })).toBeVisible();
  await page.getByRole('button', { name: 'Fermer le chat rapide' }).click();
  await expect(page.getByRole('dialog', { name: 'Chat rapide' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the board does not redraw while the focus timer ticks', async ({ page }) => {
  await open(page, data => { for (let index = 0; index < 30; index++) data.tickets.push({ ...ticket(`Ticket ${index}`), order: index }); });
  await page.getByRole('navigation', { name: 'Outils' }).getByRole('button', { name: 'Focus', exact: true }).click();
  await page.getByRole('button', { name: 'Démarrer', exact: true }).click();
  await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('button', { name: 'Tickets', exact: true }).click();
  await expect(page.locator('.tb-card')).toHaveCount(30);
  // React writes a new props object on the DOM node each time it re-renders an element: unchanged identity means no re-render.
  const snapshot = () => page.evaluate(() => Array.from(document.querySelectorAll('.tb-card,.tb-column,.tb-page')).map(node => { const key = Object.keys(node).find(name => name.startsWith('__reactProps$')); return key ? (node as unknown as Record<string, unknown>)[key] : null; }));
  const identical = () => page.evaluate(() => { const store = window as unknown as { before?: unknown[] }; const current = Array.from(document.querySelectorAll('.tb-card,.tb-column,.tb-page')).map(node => { const key = Object.keys(node).find(name => name.startsWith('__reactProps$')); return key ? (node as unknown as Record<string, unknown>)[key] : null; }); if (!store.before) { store.before = current; return null; } return current.length === store.before.length && current.every((props, index) => props === store.before![index]); });
  expect((await snapshot()).length).toBe(36);
  expect(await identical()).toBeNull();
  await expect(page.locator('.nav-timer')).toHaveCount(1);
  const first = await page.locator('.nav-timer').textContent();
  await expect.poll(() => page.locator('.nav-timer').textContent(), { timeout: 8000 }).not.toBe(first);
  await page.waitForTimeout(2200);
  expect(await identical()).toBe(true);
});

test('the local agent knows the workspace by default, online agents only when switched on', async ({ page }) => {
  await open(page);
  await page.getByRole('navigation', { name: 'Outils' }).getByRole('button', { name: 'Agents', exact: true }).click();
  await page.locator('.agent-provider-card').filter({ hasText: 'Local' }).click();
  let dialog = page.getByRole('dialog', { name: 'Nouvel agent' });
  await expect(dialog.getByRole('switch', { name: 'Connaît mon espace EpiDesk' })).toBeChecked();
  // The model runs here; with web search on (the default with tools), only its searches leave the computer.
  await expect(dialog).toContainText('seules ses recherches web en sortent.');
  await dialog.getByRole('switch', { name: 'Recherche sur internet' }).uncheck();
  await expect(dialog).toContainText('Rien ne quitte l’ordinateur.');
  await dialog.getByRole('switch', { name: 'Recherche sur internet' }).check();
  // Switching to an online provider goes back to that provider's default: nothing is shared unless asked.
  await dialog.getByRole('button', { name: 'Ollama', exact: true }).click();
  await expect(dialog.getByRole('switch', { name: 'Connaît mon espace EpiDesk' })).not.toBeChecked();
  await dialog.getByRole('button', { name: 'Local', exact: true }).click();
  await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  // Under the message field: the agent in use, and nothing to read.
  await expect(page.getByRole('combobox', { name: 'Agent', exact: true })).toHaveText('Bonsai');
  await expect(page.locator('.agent-compose-caption')).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Agent', exact: true }).click();
  await page.getByRole('option', { name: 'Ajouter un agent' }).click();
  dialog = page.getByRole('dialog', { name: 'Nouvel agent' });
  await dialog.getByRole('button', { name: 'Ollama', exact: true }).click();
  await dialog.getByLabel('Modèle', { exact: true }).fill('m');
  await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.locator('.agent-chat-head')).toContainText('Ollama');
  await expect(page.getByRole('combobox', { name: 'Agent', exact: true })).toHaveText('Ollama');
  await page.getByRole('button', { name: 'Configurer cet agent', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Configurer l’agent' });
  await dialog.getByRole('switch', { name: 'Connaît mon espace EpiDesk' }).check();
  await expect(dialog).toContainText('Tes projets, tickets, agenda et notes sont envoyés à Ollama à chaque message.');
  await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect.poll(async () => (await saved(page)).agents.map(agent => `${agent.provider}:${agent.workspace}`)).toEqual(['local:undefined', 'ollama:true']);
});

test('an agent’s reasoning and actions are shown; the agent, a project and the reasoning level are picked under the message field', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await open(page, data => {
    data.agents.push({ id: 'agent-l', name: 'Bonsai', provider: 'local', endpoint: 'http://127.0.0.1', model: 'Ternary-Bonsai-2-9B-Q2_0.gguf', system: '', color: '#ffffff', connection: 'api', thinking: false, folders: [], autoWrite: false },
      { id: 'agent-c', name: 'Claude', provider: 'anthropic', endpoint: 'https://api.anthropic.com/v1', model: 'm', system: '', color: '#ffffff', connection: 'api', thinking: false, folders: [], autoWrite: false });
    data.conversations.push({ id: 'conv-l', agentId: 'agent-l', title: 'Projet portfolio', updatedAt: now(), messages: [{ id: 'm1', role: 'user', content: 'Crée le projet Portfolio et une fiche', at: now() },
      { id: 'm2', role: 'assistant', content: 'Le projet **Portfolio** est créé.', at: now(), thinking: 'Il faut appeler create_project puis create_artifact.', steps: [{ tool: 'create_project', label: 'Projet créé : Portfolio', ok: true }, { tool: 'create_artifact', label: 'Artefact créé : fiche.md', ok: true, root: 'C:/docs/EpiDesk', path: 'fiche.md' }, { tool: 'update_ticket', label: 'Aucun ticket nommé « Maquette ».', ok: false }, { tool: 'read_page', label: 'Page lue : Le livre Rust', ok: true, url: 'https://doc.rust-lang.org/book/' }] }] });
  });
  await page.getByRole('navigation', { name: 'Outils' }).getByRole('button', { name: 'Agents', exact: true }).click();
  await page.locator('.agent-history-item > button').first().click();
  // The reasoning is folded until asked for.
  const reasoning = page.locator('.agent-reasoning');
  await expect(reasoning.locator('summary')).toHaveText('Raisonnement');
  await expect(reasoning.locator('pre')).toBeHidden();
  await reasoning.locator('summary').click();
  await expect(reasoning.locator('pre')).toHaveText('Il faut appeler create_project puis create_artifact.');
  const steps = page.getByRole('list', { name: 'Actions de l’agent' }).locator('li');
  // A file made by the agent and a page it read can both be opened from the list.
  await expect(steps).toHaveText(['Projet créé : Portfolio', 'Artefact créé : fiche.mdOuvrir', 'Aucun ticket nommé « Maquette ».', 'Page lue : Le livre RustOuvrir']);
  await expect(steps.nth(2)).toHaveClass(/is-failed/);
  await expect(steps.nth(1).getByRole('button', { name: 'Afficher fiche.md dans son dossier' })).toBeVisible();
  await expect(page.locator('.agent-markdown strong')).toHaveText('Portfolio');
  // What a message is sent with sits under the field. No switch for the tools: the agent uses them when it needs to.
  const options = page.getByRole('group', { name: 'Options du message' });
  await expect(options.getByRole('button', { name: 'Outils' })).toHaveCount(0);
  await expect(page.locator('.agent-compose-caption')).toHaveCount(0);
  // The reasoning level is a slider, from none to no limit; it shines more as it rises.
  const level = options.getByRole('slider', { name: 'Niveau de réflexion' });
  await expect(level).toHaveAttribute('aria-valuetext', 'Sans réflexion');
  await expect(level).toHaveAttribute('max', '4');
  await expect(options.locator('.effort-slider')).toHaveClass(/shine-0/);
  await level.fill('4');
  await expect(level).toHaveAttribute('aria-valuetext', 'Réflexion max');
  await expect(options.locator('.effort-slider')).toHaveClass(/shine-4/);
  await expect(options.locator('.effort-name')).toHaveText('Max');
  await level.press('ArrowLeft');
  await expect(level).toHaveAttribute('aria-valuetext', 'Réflexion poussée');
  await level.press('ArrowRight');
  await expect.poll(async () => (await saved(page)).agents.map(agent => `${agent.name}:${agent.tools}:${agent.thinking}:${agent.effort}:${agent.web}`)).toEqual(['Bonsai:undefined:true:max:undefined', 'Claude:undefined:false:undefined:undefined']);
  // The field has no handle to drag: it grows with the text, then scrolls.
  const field = page.getByLabel('Message à l’agent');
  await expect(field).toHaveCSS('resize', 'none');
  const oneLine = (await field.boundingBox())!.height;
  await field.fill('une\ndeux\ntrois\nquatre');
  expect((await field.boundingBox())!.height).toBeGreaterThan(oneLine * 2.5);
  await field.fill(Array.from({ length: 40 }, (_, index) => `ligne ${index}`).join('\n'));
  expect((await field.boundingBox())!.height).toBeLessThanOrEqual(222);
  await field.fill('');
  expect((await field.boundingBox())!.height).toBeLessThan(oneLine + 2);
  // Settings: three sections, the same slider, and what depends on the tools.
  await page.getByRole('button', { name: 'Configurer cet agent', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Configurer l’agent' });
  await expect(dialog.locator('.agent-section > h3')).toHaveText(['Modèle', 'Réflexion', 'Accès']);
  await expect(dialog.getByRole('slider', { name: 'Niveau de réflexion' })).toHaveAttribute('aria-valuetext', 'Réflexion max');
  await expect(dialog.getByRole('switch', { name: 'Peut agir avec des outils' })).toBeChecked();
  await expect(dialog.getByText('Dossiers accessibles', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('switch', { name: 'Modifier les fichiers sans demander' })).not.toBeChecked();
  // Web search comes with the tools; command lines are off until asked for.
  await expect(dialog.getByRole('switch', { name: 'Recherche sur internet' })).toBeChecked();
  await expect(dialog.getByRole('switch', { name: 'Lancer des commandes' })).not.toBeChecked();
  await dialog.getByRole('switch', { name: 'Lancer des commandes' }).check();
  await dialog.getByRole('switch', { name: 'Recherche sur internet' }).uncheck();
  await dialog.getByRole('slider', { name: 'Niveau de réflexion' }).fill('1');
  await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect.poll(async () => { const agent = (await saved(page)).agents[0]; return `${agent.tools}:${agent.commands}:${agent.effort}:${agent.web}`; }).toBe('undefined:true:low:false');
  await expect(level).toHaveAttribute('aria-valuetext', 'Réflexion rapide');
  // Without tools, what depends on them leaves the settings.
  await page.getByRole('button', { name: 'Configurer cet agent', exact: true }).click();
  await dialog.getByRole('switch', { name: 'Peut agir avec des outils' }).uncheck();
  await expect(dialog.getByRole('switch', { name: 'Recherche sur internet' })).toHaveCount(0);
  await expect(dialog.getByText('Dossiers accessibles', { exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Annuler', exact: true }).click();
  // The agent is picked under the field too. Claude's API has no reasoning level to set here.
  const agents = options.getByRole('combobox', { name: 'Agent', exact: true });
  await agents.click();
  await expect(page.getByRole('option')).toHaveText(['Bonsai', 'Claude', 'Ajouter un agent']);
  await page.getByRole('option', { name: 'Claude' }).click();
  await expect(page.locator('.agent-chat-head')).toContainText('Claude');
  await expect(options.getByRole('slider', { name: 'Niveau de réflexion' })).toHaveCount(0);
  await agents.click();
  await page.getByRole('option', { name: 'Bonsai' }).click();
  await expect(page.locator('.agent-chat-head')).toContainText('Bonsai');
  // The page is the conversation: no heading, tabs or shortcuts above it, and it fills the content area.
  await expect(page.locator('.agents-page .page-head, .agent-tabs, .agent-web-shortcuts')).toHaveCount(0);
  // The conversation fills the page's panel from top to bottom (the panel's own line apart).
  const studio = (await page.locator('.agent-studio').boundingBox())!, frame = (await page.locator('.content-panel').boundingBox())!;
  expect([Math.round(studio.y - frame.y), Math.round(frame.height - studio.height)]).toEqual([1, 2]);
  // The quick chat can take most of the window, and remembers it.
  await page.keyboard.press('Control+j');
  const panel = page.getByRole('dialog', { name: 'Chat rapide' });
  const width = async () => (await panel.boundingBox())!.width;
  const small = await width();
  await panel.getByRole('button', { name: 'Agrandir le chat' }).click();
  await expect(panel).toHaveClass(/is-large/);
  expect(await width()).toBeGreaterThan(small + 200);
  await expect(panel.getByRole('button', { name: 'Ouvrir dans la page Agents' })).toBeVisible();
  await page.getByRole('button', { name: 'Fermer le chat rapide' }).click();
  await page.keyboard.press('Control+j');
  await expect(panel).toHaveClass(/is-large/);
  await panel.getByRole('button', { name: 'Réduire le chat' }).click();
  await expect(panel).not.toHaveClass(/is-large/);
  expect(errors).toEqual([]);
});

test('"@" names an item of the workspace and "/" picks a tool, from the message field', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await open(page, data => {
    data.agents.push({ id: 'agent-l', name: 'Bonsai', provider: 'local', endpoint: 'http://127.0.0.1', model: 'Ternary-Bonsai-2-9B-Q2_0.gguf', system: '', color: '#ffffff', connection: 'api', thinking: false, folders: [], autoWrite: false });
    data.projects.push({ id: 'p1', name: 'Mini shell', description: 'Un shell en C', color: '#013AFB', icon: 'terminal', iconMode: 'auto', status: 'active', due: '', tags: [], repo: '', folder: '', createdAt: now() });
    data.tickets.push({ ...ticket('Écrire le parser'), projectId: 'p1' }, ticket('Gérer les pipes'));
    data.notes.push({ id: 'n1', title: 'Git', body: '<p>git status</p>', format: 'html', pinned: false, updatedAt: now(), tags: [] });
  });
  await page.getByRole('navigation', { name: 'Outils' }).getByRole('button', { name: 'Agents', exact: true }).click();
  const field = page.getByLabel('Message à l’agent'), chips = page.locator('.agent-chip');
  await expect(field).toHaveAttribute('placeholder', 'Écris à Bonsai… @ pour citer, / pour un outil');
  // "@" opens the list of what can be shared: the workspace (shown whole when it is small), then the views of all of it.
  await field.pressSequentially('regarde @');
  const menu = page.getByRole('listbox', { name: 'Éléments à citer' });
  await expect(menu.getByRole('option')).toHaveCount(14);
  await expect(menu.getByRole('option').filter({ hasText: 'Lien ·' })).toHaveCount(4);
  await expect(menu.getByRole('option').filter({ hasText: 'Espace ·' })).toHaveText([/^Tous mes tickets/, /^Mon agenda/, /^Toutes mes notes/, /^Tous mes projets/, /^Ma scolarité/, /^Mes rappels/]);
  await expect(menu.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
  await field.pressSequentially('par');
  await expect(menu.getByRole('option')).toHaveText([/^Écrire le parserTicket · À faire · Mini shell$/]);
  // Enter picks the item instead of sending the message.
  await field.press('Enter');
  await expect(field).toHaveValue('regarde @Écrire le parser ');
  await expect(menu).toHaveCount(0);
  await expect(chips).toHaveText(['Écrire le parser']);
  expect((await saved(page)).conversations).toEqual([]);
  // Arrow keys move in the list; a click picks too and leaves the cursor in the field.
  await field.pressSequentially('et @');
  await field.press('ArrowDown');
  await expect(menu.getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true');
  await field.pressSequentially('mini');
  await menu.getByRole('option', { name: /Mini shell/ }).click();
  await expect(field).toHaveValue('regarde @Écrire le parser et @Mini shell ');
  await expect(field).toBeFocused();
  // Escape closes the list and nothing else; a name typed in full counts like a picked one.
  await field.pressSequentially('@gi');
  await expect(menu).toBeVisible();
  await field.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(page.locator('.agent-studio')).toBeVisible();
  await field.pressSequentially('t ');
  await expect(chips).toHaveText(['Écrire le parser', 'Mini shell', 'Git']);
  // Sent: the message keeps what was typed, followed by the content of each named item (the web preview cannot reach a model).
  await field.press('Enter');
  await expect(page.locator('.agent-transcript .agent-error')).toBeVisible();
  await expect.poll(async () => (await saved(page)).conversations.length).toBe(1);
  const stored = (await saved(page)).conversations[0].messages[0].content;
  expect(stored.startsWith('regarde @Écrire le parser et @Mini shell @git\n\n--- Contexte EpiDesk partagé ---\nTicket : Écrire le parser [À faire] · priorité normale · projet Mini shell')).toBe(true);
  expect(stored).toContain('\n\nProjet : Mini shell\nUn shell en C\nTickets :\n- [À faire] Écrire le parser');
  expect(stored).toContain('\n\nNote : Git\ngit status');
  await expect(page.locator('.agent-shared-context summary')).toHaveText('Contexte partagé');
  await expect(page.locator('.agent-message-text')).toHaveText('regarde @Écrire le parser et @Mini shell @git');
  await expect(chips).toHaveCount(0);
  // "/" as the first thing of a message lists the agent's tools; Tab picks one, shown as what the agent will start with.
  await field.pressSequentially('/');
  const tools = page.getByRole('listbox', { name: 'Outils à utiliser' });
  await expect(tools.getByRole('option')).toHaveCount(35);
  await field.pressSequentially('web');
  // A tool is found by its name first, then by what it does.
  await expect(tools.getByRole('option')).toHaveText([/^\/web_searchCherche sur internet$/, /^\/open_link/, /^\/read_page/]);
  await field.press('Backspace'); await field.press('Backspace'); await field.press('Backspace');
  await field.pressSequentially('calcul');
  await expect(tools.getByRole('option')).toHaveText([/^\/calculate/]);
  for (let index = 0; index < 6; index++) await field.press('Backspace');
  await field.pressSequentially('web');
  await field.press('Tab');
  await expect(field).toHaveValue('/web_search ');
  await expect(page.locator('.agent-chip.is-tool')).toHaveText('web_search');
  await field.pressSequentially('rust @mini');
  await field.press('Enter');
  await expect(chips).toHaveText(['web_search', 'Mini shell']);
  // "/" works in the middle of a message too, wherever it starts a word; the tool is taken out of what the agent reads.
  await field.fill('');
  await field.pressSequentially('regarde aussi sur internet /');
  await expect(tools.getByRole('option')).toHaveCount(35);
  await field.pressSequentially('wik');
  await expect(tools.getByRole('option')).toHaveText([/^\/wikipedia/]);
  await field.press('Enter');
  await expect(field).toHaveValue('regarde aussi sur internet /wikipedia ');
  await expect(chips).toHaveText(['wikipedia']);
  // A view of the whole workspace is shared like an item.
  await field.pressSequentially('et @agen');
  await expect(menu.getByRole('option')).toHaveText([/^Mon agendaEspace · les 60 prochains jours$/]);
  await field.press('Enter');
  await expect(chips).toHaveText(['wikipedia', 'Mon agenda']);
  await field.press('Enter');
  await expect.poll(async () => (await saved(page)).conversations[0].messages.length).toBe(2);
  expect((await saved(page)).conversations[0].messages[1].content).toBe('regarde aussi sur internet /wikipedia et @Mon agenda\n\n--- Contexte EpiDesk partagé ---\nAgenda des 60 prochains jours : aucun événement prévu.');
  // A path or a tool the agent does not have stays plain text.
  await field.fill('ouvre src/');
  await expect(tools).toHaveCount(0);
  await field.fill('/run_command ls');
  await expect(chips).toHaveCount(0);
  // The quick chat has the same field.
  await field.fill('');
  await page.keyboard.press('Control+j');
  const panel = page.getByRole('dialog', { name: 'Chat rapide' });
  await panel.getByLabel('Message à l’agent').pressSequentially('@pip');
  await expect(panel.getByRole('listbox', { name: 'Éléments à citer' }).getByRole('option')).toHaveText([/^Gérer les pipes/]);
  // Escape closes the list first, the panel only afterwards.
  await page.keyboard.press('Escape');
  await expect(panel.getByRole('listbox')).toHaveCount(0);
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  expect(errors).toEqual([]);
});

// The margins of the content area change with the density setting and the window size, and pages are capped at 1500 px:
// the Agents page ignores all of that.
for (const [density, width] of [['compact', 1100], ['normal', 1400], ['comfortable', 1720], ['comfortable', 2400]] as const) test(`the Agents page fills the whole content area (${density} density, ${width} px wide)`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await open(page, data => {
    data.settings.density = density;
    data.agents.push({ id: 'agent-l', name: 'Bonsai', provider: 'local', endpoint: 'http://127.0.0.1', model: 'Ternary-Bonsai-2-9B-Q2_0.gguf', system: '', color: '#ffffff', connection: 'api', thinking: false, folders: [], autoWrite: false });
  });
  await page.getByRole('navigation', { name: 'Outils' }).getByRole('button', { name: 'Agents', exact: true }).click();
  await expect(page.locator('.agent-studio')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-density', density);
  // Edge to edge of the page's panel, once the page has slid in: only the panel's own line (1 px) on each side. The panel itself starts at the menu, under the bar, and stops 10 px before the window's right and bottom edges.
  await expect.poll(async () => { const panel = (await page.locator('.content-panel').boundingBox())!, studio = (await page.locator('.agent-studio').boundingBox())!; return [Math.round(studio.x - panel.x), Math.round(studio.y - panel.y), Math.round(panel.x + panel.width - studio.x - studio.width), Math.round(panel.y + panel.height - studio.y - studio.height)]; }).toEqual([1, 1, 1, 1]);
  await expect.poll(async () => { const side = (await page.locator('.sidebar').boundingBox())!, bar = (await page.locator('.shell-bar').boundingBox())!, panel = (await page.locator('.content-panel').boundingBox())!; return [Math.round(panel.x - side.x - side.width), Math.round(panel.y - bar.y - bar.height), Math.round(panel.x + panel.width), Math.round(panel.y + panel.height)]; }).toEqual([0, 0, width - 10, 890]);
  // Another page keeps its margins.
  await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('button', { name: 'Agenda', exact: true }).click();
  await expect(page.locator('.main-content.page-agenda')).toBeVisible();
  expect(parseFloat(await page.locator('.main-content').evaluate(node => getComputedStyle(node).paddingLeft))).toBeGreaterThan(10);
});
