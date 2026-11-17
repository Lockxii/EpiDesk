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
  const search = async (text: string) => { await page.keyboard.press('Control+k'); await page.getByLabel('Rechercher une action').fill(text); };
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
  await dialog.getByRole('switch', { name: 'Réfléchir avant de répondre' }).check();
  await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect.poll(async () => (await saved(page)).agents.map(agent => `${agent.provider}:${agent.thinking}`)).toEqual(['local:true']);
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
  await expect(dialog).toContainText('Rien ne quitte l’ordinateur.');
  // Switching to an online provider goes back to that provider's default: nothing is shared unless asked.
  await dialog.getByRole('button', { name: 'Ollama', exact: true }).click();
  await expect(dialog.getByRole('switch', { name: 'Connaît mon espace EpiDesk' })).not.toBeChecked();
  await dialog.getByRole('button', { name: 'Local', exact: true }).click();
  await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.locator('.agent-compose-caption')).toHaveText('Bonsai voit tes projets, tickets, agenda et notes, et peut agir dessus.');
  await page.getByRole('button', { name: 'Ajouter un agent', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Nouvel agent' });
  await dialog.getByRole('button', { name: 'Ollama', exact: true }).click();
  await dialog.getByLabel('Modèle', { exact: true }).fill('m');
  await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.locator('.agent-chat-head')).toContainText('Ollama');
  await expect(page.locator('.agent-compose-caption')).toHaveCount(0);
  await page.getByRole('button', { name: 'Configurer cet agent', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Configurer l’agent' });
  await dialog.getByRole('switch', { name: 'Connaît mon espace EpiDesk' }).check();
  await expect(dialog).toContainText('sont envoyés à Ollama à chaque message.');
  await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.locator('.agent-compose-caption')).toHaveText('Tes projets, tickets, agenda et notes sont envoyés à Ollama à chaque message.');
  await expect.poll(async () => (await saved(page)).agents.map(agent => `${agent.provider}:${agent.workspace}`)).toEqual(['local:undefined', 'ollama:true']);
});

test('an agent’s reasoning and actions are shown, and its tools can be switched from the chat', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await open(page, data => {
    data.agents.push({ id: 'agent-l', name: 'Bonsai', provider: 'local', endpoint: 'http://127.0.0.1', model: 'Ternary-Bonsai-2-9B-Q2_0.gguf', system: '', color: '#ffffff', connection: 'api', thinking: false, folders: [], autoWrite: false },
      { id: 'agent-c', name: 'Claude', provider: 'anthropic', endpoint: 'https://api.anthropic.com/v1', model: 'm', system: '', color: '#ffffff', connection: 'api', thinking: false, folders: [], autoWrite: false });
    data.conversations.push({ id: 'conv-l', agentId: 'agent-l', title: 'Projet portfolio', updatedAt: now(), messages: [{ id: 'm1', role: 'user', content: 'Crée le projet Portfolio et une fiche', at: now() },
      { id: 'm2', role: 'assistant', content: 'Le projet **Portfolio** est créé.', at: now(), thinking: 'Il faut appeler create_project puis create_artifact.', steps: [{ tool: 'create_project', label: 'Projet créé : Portfolio', ok: true }, { tool: 'create_artifact', label: 'Artefact créé : fiche.md', ok: true, root: 'C:/docs/EpiDesk', path: 'fiche.md' }, { tool: 'update_ticket', label: 'Aucun ticket nommé « Maquette ».', ok: false }] }] });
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
  await expect(steps).toHaveText(['Projet créé : Portfolio', 'Artefact créé : fiche.mdOuvrir', 'Aucun ticket nommé « Maquette ».']);
  await expect(steps.nth(2)).toHaveClass(/is-failed/);
  await expect(steps.nth(1).getByRole('button', { name: 'Afficher fiche.md dans son dossier' })).toBeVisible();
  await expect(page.locator('.agent-markdown strong')).toHaveText('Portfolio');
  // Local agents act with tools unless switched off; the switches sit under the composer.
  const options = page.getByRole('group', { name: 'Options de l’agent' });
  await expect(options.getByRole('button', { name: 'Outils' })).toHaveAttribute('aria-pressed', 'true');
  await options.getByRole('button', { name: 'Outils' }).click();
  await options.getByRole('button', { name: 'Réflexion' }).click();
  await expect.poll(async () => (await saved(page)).agents.map(agent => `${agent.name}:${agent.tools}:${agent.thinking}`)).toEqual(['Bonsai:false:true', 'Claude:undefined:false']);
  await page.getByRole('button', { name: 'Configurer cet agent', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Configurer l’agent' });
  await expect(dialog.getByRole('switch', { name: 'Peut agir avec des outils' })).not.toBeChecked();
  await dialog.getByRole('switch', { name: 'Peut agir avec des outils' }).check();
  await expect(dialog.getByText('Dossiers accessibles', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('switch', { name: 'Modifier les fichiers sans demander' })).not.toBeChecked();
  await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect.poll(async () => (await saved(page)).agents[0].tools).toBe(true);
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
