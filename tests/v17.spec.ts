import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { initialWorkspace, localDate } from '../src/model';
import type { Workspace } from '../src/model';
import { chartSvg } from '../src/rich';

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('epidesk-workspace') || '{}') as Workspace);
async function open(page: Page, change: (data: Workspace) => void = () => {}) {
  const data = initialWorkspace(); change(data);
  // The user's display settings: larger spacing, round corners.
  data.settings.density = 'comfortable'; data.settings.radius = 'round';
  await page.addInitScript(value => { if (!localStorage.getItem('epidesk-workspace')) localStorage.setItem('epidesk-workspace', JSON.stringify(value)); }, data);
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Outils' })).toBeVisible();
  return data;
}
const day = (offset: number) => { const date = new Date(); date.setDate(date.getDate() + offset); return localDate(date); };
const bonsai = (data: Workspace, extra: Partial<Workspace['agents'][number]> = {}) => { data.agents.push({ id: 'agent-l', name: 'Bonsai', provider: 'local', endpoint: 'http://127.0.0.1', model: 'Ternary-Bonsai-2-9B-Q2_0.gguf', system: '', color: '#ffffff', connection: 'api', thinking: false, folders: [], autoWrite: false, ...extra }); };
const project = (data: Workspace) => { data.projects.push({ id: 'p1', name: 'Mini shell', description: '', color: '#013AFB', icon: 'terminal', iconMode: 'auto', status: 'active', due: '', tags: [], repo: '', folder: '', createdAt: '' }); };
const agents = (page: Page) => page.getByRole('navigation', { name: 'Outils' }).getByRole('button', { name: 'Agents', exact: true });
const reminders = (page: Page) => page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('button', { name: /^Rappels/ });

const pickMode = async (page: Page, name: string) => { await page.getByRole('button', { name: /^Mode :/ }).click(); await page.getByRole('menu', { name: 'Mode de l’agent' }).getByRole('menuitemradio', { name: new RegExp(`^${name.replace(/[()]/g, '\\$&')}`) }).click(); };

test('the mode of an agent is picked from a menu under the message field, and Yolo is explained once', async ({ page }) => {
  await page.setViewportSize({ width: 2160, height: 1100 });
  await open(page, data => bonsai(data));
  await agents(page).click();
  const pill = page.getByRole('button', { name: /^Mode :/ }), menu = page.getByRole('menu', { name: 'Mode de l’agent' }), field = page.getByLabel('Message à l’agent');
  // An agent asks before what matters unless chosen otherwise.
  await expect(pill).toHaveAccessibleName('Mode : Demander la permission');
  await expect(pill).toHaveText('Demander');
  // The agent, the project, the mode and the reasoning level hold on one line.
  const tops = await page.getByRole('group', { name: 'Options du message' }).locator(':scope > *').evaluateAll(nodes => nodes.filter(node => node.getBoundingClientRect().width > 0).map(node => Math.round(node.getBoundingClientRect().top + node.getBoundingClientRect().height / 2)));
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(2);
  // The menu names the five modes and says what each one does; it opens above the field, inside the window.
  await pill.click();
  await expect(menu.getByRole('menuitemradio')).toHaveText([/^ChatDiscute et consulte, sans rien modifier$/, /^Mode planPrépare une checklist à valider$/, /^Demander la permissionDemande avant chaque action sensible$/, /^Accepter les modificationsModifie les fichiers sans demander$/, /^Tout autoriser \(Yolo\)Toutes les permissions, aucune question$/]);
  const [box, button] = [(await menu.boundingBox())!, (await pill.boundingBox())!];
  expect(box.y).toBeGreaterThanOrEqual(8);
  expect(box.y + box.height).toBeLessThanOrEqual(button.y);
  // The current mode is ticked and has the focus; the arrows move, Enter chooses, the focus goes back to the pill.
  const current = menu.getByRole('menuitemradio', { name: /^Demander la permission/ });
  await expect(current).toHaveAttribute('aria-checked', 'true');
  await expect(current).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect(pill).toHaveAccessibleName('Mode : Mode plan');
  await expect(pill).toBeFocused();
  await expect(field).toHaveAttribute('placeholder', /Que veux-tu préparer \? Bonsai en fait une checklist/);
  await expect.poll(async () => (await saved(page)).agents[0].mode).toBe('plan');
  // In Plan mode "/" only offers what the agent can use: reading tools and the checklist.
  await field.fill('/');
  const tools = page.getByRole('listbox', { name: 'Outils à utiliser' });
  await expect(tools.getByRole('option', { name: /create_checklist/ })).toBeVisible();
  await expect(tools.getByRole('option', { name: /create_ticket/ })).toHaveCount(0);
  await field.fill('');
  // Escape and a click elsewhere close the menu and change nothing.
  await pill.click();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await pill.click();
  await page.locator('.agent-transcript').click({ position: { x: 12, y: 12 } });
  await expect(menu).toHaveCount(0);
  await expect(pill).toHaveAccessibleName('Mode : Mode plan');
  // Accepting file changes is the same mode as asking, with files changed without a question.
  await pickMode(page, 'Accepter les modifications');
  await expect(pill).toHaveText('Modifs auto');
  await expect.poll(async () => { const agent = (await saved(page)).agents[0]; return [agent.mode, agent.autoWrite]; }).toEqual(['code', true]);
  await pickMode(page, 'Demander la permission');
  await expect.poll(async () => { const agent = (await saved(page)).agents[0]; return [agent.mode, agent.autoWrite]; }).toEqual(['code', false]);
  // Yolo asks first, once: cancelling changes nothing.
  await pickMode(page, 'Tout autoriser (Yolo)');
  const warning = page.getByRole('dialog', { name: 'Activer le mode Yolo ?' });
  await expect(warning).toContainText('aura toutes les permissions et ne te demandera plus rien');
  await warning.getByRole('button', { name: 'Annuler' }).click();
  await expect(pill).toHaveAccessibleName('Mode : Demander la permission');
  await pickMode(page, 'Tout autoriser (Yolo)');
  await page.getByRole('dialog', { name: 'Activer le mode Yolo ?' }).getByRole('button', { name: 'Activer Yolo' }).click();
  await expect(pill).toHaveAccessibleName('Mode : Tout autoriser (Yolo)');
  await expect(pill).toHaveText('Yolo');
  await expect(page.locator('.agent-compose')).toHaveClass(/is-yolo/);
  await expect.poll(async () => (await saved(page)).agents[0].mode).toBe('yolo');
  await pickMode(page, 'Chat');
  await expect.poll(async () => (await saved(page)).agents[0].mode).toBe('chat');
  await pickMode(page, 'Tout autoriser (Yolo)');
  await expect(page.getByRole('dialog', { name: 'Activer le mode Yolo ?' })).toHaveCount(0);
  await expect(pill).toHaveText('Yolo');
  // The mode belongs to the agent: it is there again after a restart.
  await page.reload();
  await agents(page).click();
  await expect(page.getByRole('button', { name: /^Mode :/ })).toHaveAccessibleName('Mode : Tout autoriser (Yolo)');
});

test('what was always allowed is listed in the menu of modes and can be withdrawn', async ({ page }) => {
  await open(page, data => bonsai(data, { allow: ['delete', 'urls'] }));
  await agents(page).click();
  const pill = page.getByRole('button', { name: /^Mode :/ }), menu = page.getByRole('menu', { name: 'Mode de l’agent' });
  await pill.click();
  await expect(menu).toContainText('Toujours autorisé :');
  await expect(menu.getByRole('button', { name: /^Retirer l’autorisation/ })).toHaveText(['Suppressions', 'Adresses web']);
  await menu.getByRole('button', { name: 'Retirer l’autorisation : Suppressions' }).click();
  await expect.poll(async () => (await saved(page)).agents[0].allow).toEqual(['urls']);
  // Withdrawing leaves the menu open, and the mode as it was.
  await expect(menu.getByRole('button', { name: /^Retirer l’autorisation/ })).toHaveText(['Adresses web']);
  await menu.getByRole('button', { name: 'Retirer l’autorisation : Adresses web' }).click();
  await expect.poll(async () => (await saved(page)).agents[0].allow).toEqual([]);
  await expect(menu).toContainText('Quand Bonsai te demande un accord, « Toujours autoriser » évite la question les fois suivantes.');
  await expect(menu.getByRole('menuitemradio', { name: /^Demander la permission/ })).toHaveAttribute('aria-checked', 'true');
  // The menu stays inside the narrow chat panel too.
  await page.keyboard.press('Escape');
  await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('button', { name: 'Accueil', exact: true }).click();
  await page.keyboard.press('Control+j');
  const quick = page.getByRole('dialog', { name: 'Chat rapide' });
  await quick.getByRole('button', { name: /^Mode :/ }).click();
  const shape = await quick.getByRole('menu', { name: 'Mode de l’agent' }).evaluate(node => { const box = node.getBoundingClientRect(); return [box.left >= 8, box.right <= innerWidth - 4, box.top >= 8]; });
  expect(shape).toEqual([true, true, true]);
});

test('an answer shows its checklist, cards, revision cards and chart; the checklist is ticked there', async ({ page }) => {
  const svg = chartSvg({ type: 'barres', title: 'Notes du semestre', labels: ['C', 'Web'], values: [3.2, 2.8], unit: '/4' });
  await open(page, data => {
    bonsai(data);
    data.checklists.push({ id: 'c1', title: 'Rendre le projet', items: [{ id: 's1', text: 'Écrire le parser', done: true }, { id: 's2', text: 'Tester', done: false }, { id: 's3', text: 'Pousser', done: false }], projectId: '', remindAt: `${day(1)}T18:00`, notified: false, createdAt: '', source: 'agent' });
    const step = (tool: string, label: string, block: unknown) => ({ tool, label, ok: true, args: '{}', result: 'ok', block: JSON.stringify(block) });
    data.conversations.push({ id: 'conv', agentId: 'agent-l', title: 'Plan du projet', updatedAt: new Date().toISOString(), messages: [
      { id: 'm1', role: 'user', content: 'Un plan ?', at: new Date().toISOString() },
      { id: 'm2', role: 'assistant', content: 'Voici le plan.', at: new Date().toISOString(), steps: [
        step('create_checklist', 'Checklist créée : Rendre le projet (3 étapes)', { type: 'plan', id: 'c1', title: 'Rendre le projet', steps: [{ text: 'x' }] }),
        step('create_checklist', 'Checklist créée : Disparue (1 étape)', { type: 'plan', id: 'absente', title: 'Disparue', steps: [{ text: 'Une étape gardée' }] }),
        step('show_card', 'Carte affichée : Le pipe', { type: 'card', kind: 'définition', title: 'Le pipe', text: 'Un tube relie deux processus.', items: ['pipe() crée deux descripteurs', '<img src=x onerror=alert(1)>'] }),
        step('show_flashcards', 'Cartes de révision : Git (2)', { type: 'flashcards', title: 'Git', cards: [{ question: 'Créer une branche ?', answer: 'git switch -c nom' }, { question: 'Annuler un commit ?', answer: 'git revert' }] }),
        step('show_chart', 'Graphique affiché : Notes du semestre', { type: 'chart', title: 'Notes du semestre', svg }),
        { tool: 'create_ticket', label: 'Ticket créé : Relire', ok: true, args: '{}', result: 'ok' },
        { tool: 'show_card', label: 'Carte abîmée', ok: true, args: '{}', result: 'ok', block: '{"type":"card"' }] }] });
  });
  await agents(page).click();
  await page.getByText('Plan du projet').first().click();
  const answer = page.locator('.agent-message.assistant');
  // What became a block is not listed again among the actions; the rest still is.
  await expect(answer.getByRole('list', { name: 'Actions de l’agent' }).getByRole('listitem')).toHaveText(['Ticket créé : Relire']);
  // The checklist is the one of the workspace: ticking here is ticking there.
  const plan = answer.getByRole('region', { name: 'Checklist : Rendre le projet' });
  await expect(plan.getByRole('img', { name: '1 étape validée sur 3' })).toBeVisible();
  await expect(plan).toContainText(/Rappel demain à 18:00/);
  await plan.getByRole('checkbox', { name: 'Tester' }).check();
  await expect(plan.getByRole('img', { name: '2 étapes validées sur 3' })).toBeVisible();
  await expect.poll(async () => (await saved(page)).checklists[0].items.map(item => item.done)).toEqual([true, true, false]);
  await plan.getByRole('checkbox', { name: 'Pousser' }).check();
  await expect(plan).toContainText('Tout est validé.');
  // A checklist deleted since then keeps its steps, without boxes to tick.
  const gone = answer.getByRole('region', { name: 'Checklist : Disparue' });
  await expect(gone).toContainText('Une étape gardée');
  await expect(gone).toContainText('Cette checklist a été supprimée.');
  await expect(gone.getByRole('checkbox')).toHaveCount(0);
  // A card: its text is text, whatever it contains.
  const card = answer.getByRole('region', { name: 'Définition : Le pipe' });
  await expect(card.getByRole('listitem')).toHaveText(['pipe() crée deux descripteurs', '<img src=x onerror=alert(1)>']);
  await expect(card.locator('img')).toHaveCount(0);
  // Revision cards: one at a time, turned over with a click, changed with the arrows.
  const cards = answer.getByRole('region', { name: 'Cartes de révision : Git' });
  await expect(cards).toContainText('1 / 2');
  await cards.getByRole('button', { name: /^Question : Créer une branche \?/ }).click();
  await expect(cards.getByRole('button', { name: /^Réponse : git switch -c nom/ })).toBeVisible();
  await cards.getByRole('button', { name: 'Carte suivante' }).click();
  await expect(cards).toContainText('2 / 2');
  await expect(cards.getByRole('button', { name: /^Question : Annuler un commit \?/ })).toBeVisible();
  // The chart is a picture drawn from the numbers.
  const chart = answer.getByRole('img', { name: 'Graphique : Notes du semestre' });
  await expect(chart).toBeVisible();
  expect(await chart.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBe(640);
  // Blocks never overflow the conversation, at the user's width as in a narrow window.
  for (const width of [2160, 1100]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(await page.locator('.agent-transcript').evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  }
  // From the checklist, the Rappels page is one click away.
  await plan.getByRole('button', { name: 'Ouvrir dans Rappels' }).click();
  await expect(page.getByRole('heading', { name: 'Rappels', level: 1 })).toBeVisible();
  await expect(page.getByRole('article', { name: 'Checklist : Rendre le projet' })).toContainText('Terminée');
});

test('the Rappels page holds reminders by moment and checklists to tick', async ({ page }) => {
  await page.setViewportSize({ width: 2160, height: 1100 });
  await open(page, data => {
    project(data);
    const reminder = (id: string, title: string, at: string, extra: Partial<Workspace['reminders'][number]> = {}): Workspace['reminders'][number] => ({ id, title, at, note: '', projectId: '', done: false, notified: false, createdAt: '', ...extra });
    data.reminders.push(reminder('r1', 'Rendre le TP', `${day(-1)}T18:00`, { projectId: 'p1', notified: true, note: 'Dépôt + PDF' }), reminder('r2', 'Réviser les pipes', `${day(1)}T09:00`), reminder('r3', 'Rapport de stage', `${day(4)}T14:00`), reminder('r4', 'Cotisation', `${day(-3)}T12:00`, { done: true, notified: true }));
    data.checklists.push({ id: 'c1', title: 'Soutenance', items: [{ id: 's1', text: 'Slides', done: true }, { id: 's2', text: 'Répéter', done: false }], projectId: 'p1', remindAt: '', notified: false, createdAt: '', source: 'agent' });
  });
  // The menu counts what is late or due today.
  await expect(reminders(page)).toContainText('1');
  await reminders(page).click();
  await expect(page.getByRole('heading', { name: 'Rappels', level: 1 })).toBeVisible();
  const column = page.getByRole('region', { name: 'Rappels', exact: true }), late = column.getByRole('region', { name: 'En retard' }), later = column.getByRole('region', { name: 'À venir' });
  await expect(late.getByRole('listitem')).toHaveText([/Rendre le TP.*hier à 18:00.*en retard.*Mini shell.*Dépôt \+ PDF/]);
  await expect(later.getByRole('listitem')).toHaveText([/Réviser les pipes.*demain à 09:00/, /Rapport de stage/]);
  await expect(column.getByRole('region', { name: 'Aujourd’hui' })).toHaveCount(0);
  // The two columns sit side by side on a wide window, within the page's width.
  const boxes = await Promise.all([column, page.getByRole('region', { name: 'Checklists' })].map(async region => (await region.boundingBox())!));
  expect(boxes[1].x).toBeGreaterThan(boxes[0].x + boxes[0].width);
  expect(Math.abs(boxes[0].y - boxes[1].y)).toBeLessThan(4);
  // A new reminder: what, when (tomorrow morning in one click), for which project.
  await page.getByRole('button', { name: 'Nouveau rappel' }).click();
  const title = page.getByLabel('Nouveau rappel', { exact: true });
  await expect(title).toBeFocused();
  // No square outline around a focused field of this page: its box shows the focus.
  expect(await title.evaluate(node => getComputedStyle(node).outlineStyle)).toBe('none');
  for (const name of ['Heure du rappel', 'Ajouter une étape à Soutenance', 'Titre de la checklist']) { const field = page.getByLabel(name, { exact: true }).first(); await field.focus(); expect(await field.evaluate(node => getComputedStyle(node).outlineStyle)).toBe('none'); }
  await title.focus();
  await title.fill('Finir le Mini shell');
  await page.getByRole('button', { name: 'Demain, 9:00' }).click();
  await expect(page.getByLabel('Heure du rappel')).toHaveValue('09:00');
  await page.getByLabel('Heure du rappel').fill('18:30');
  await page.getByRole('combobox', { name: 'Projet du rappel' }).click();
  await page.getByRole('option', { name: 'Mini shell' }).click();
  await title.press('Enter');
  await expect(page.getByText('Rappel programmé demain à 18:30')).toBeVisible();
  await expect(later.getByRole('listitem')).toHaveText([/Réviser les pipes/, /Finir le Mini shell.*demain à 18:30.*Mini shell/, /Rapport de stage/]);
  await expect.poll(async () => (await saved(page)).reminders.find(item => item.title === 'Finir le Mini shell')).toMatchObject({ at: `${day(1)}T18:30`, projectId: 'p1', done: false, notified: false });
  await expect(title).toHaveValue('');
  // A moment already gone is refused.
  await title.fill('Trop tard');
  await page.getByRole('button', { name: 'Jour du rappel', exact: true }).click();
  await page.getByRole('dialog', { name: 'Calendrier : Jour du rappel' }).getByRole('button', { name: 'Aujourd’hui' }).click();
  await page.getByLabel('Heure du rappel').fill('00:00');
  await title.press('Enter');
  await expect(page.getByText('Ce moment est déjà passé : choisis une heure à venir')).toBeVisible();
  await title.fill('');
  // A late reminder is put off by an hour, or marked as done; a done one can be found again.
  await late.getByRole('button', { name: 'Reporter d’une heure' }).click();
  await expect(late).toHaveCount(0);
  await expect.poll(async () => { const item = (await saved(page)).reminders.find(entry => entry.id === 'r1')!; return [item.notified, item.at > `${day(0)}T00:00`]; }).toEqual([false, true]);
  await page.getByRole('checkbox', { name: 'Marquer « Réviser les pipes » comme fait' }).click();
  await expect(later.getByRole('listitem')).toHaveCount(2);
  await page.getByText('Faits', { exact: false }).first().click();
  const done = page.locator('.reminder-done');
  await expect(done.getByRole('listitem')).toHaveCount(2);
  // Edited in a dialog; deleted with a way back.
  await later.getByRole('button', { name: 'Modifier le rappel Rapport de stage' }).click();
  const dialog = page.getByRole('dialog', { name: 'Modifier le rappel' });
  await dialog.getByLabel('Me rappeler de').fill('Rapport de stage (version finale)');
  await dialog.getByLabel('Détail').fill('PDF signé');
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(later).toContainText('Rapport de stage (version finale)');
  await expect(later).toContainText('PDF signé');
  await later.getByRole('button', { name: 'Supprimer le rappel Rapport de stage (version finale)' }).click();
  await expect(later).not.toContainText('Rapport de stage');
  await page.getByRole('button', { name: 'Annuler', exact: true }).click();
  await expect(later).toContainText('Rapport de stage (version finale)');

  // Checklists: the one an agent proposed, ticked and extended here; a new one written by hand.
  const list = page.getByRole('article', { name: 'Checklist : Soutenance' });
  await expect(list).toContainText('Proposée par un agent');
  await expect(list).toContainText('Mini shell');
  await list.getByRole('textbox', { name: 'Ajouter une étape à Soutenance' }).fill('Dormir');
  await list.getByRole('textbox', { name: 'Ajouter une étape à Soutenance' }).press('Enter');
  await list.getByRole('checkbox', { name: 'Répéter' }).check();
  await expect(list.getByRole('img', { name: '2 étapes validées sur 3' })).toBeVisible();
  await list.getByRole('button', { name: 'Retirer l’étape Dormir' }).click();
  await expect(list).toContainText('Terminée');
  await expect.poll(async () => (await saved(page)).checklists[0].items.map(item => [item.text, item.done])).toEqual([['Slides', true], ['Répéter', true]]);
  // Its reminder: a day and a time, kept with it.
  await list.getByRole('button', { name: 'Rappel, projet' }).click();
  const settings = page.getByRole('dialog', { name: 'Rappel et projet' });
  await settings.getByRole('button', { name: 'Jour', exact: true }).click();
  await settings.getByRole('dialog', { name: 'Calendrier : Jour du rappel' }).getByRole('button', { name: 'Aujourd’hui' }).click();
  await settings.getByLabel('Heure').fill('23:59');
  await settings.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(list.getByRole('button', { name: 'Rappel aujourd’hui à 23:59' })).toBeVisible();
  await expect.poll(async () => (await saved(page)).checklists[0].remindAt).toBe(`${day(0)}T23:59`);
  await page.getByRole('button', { name: 'Nouvelle checklist' }).first().click();
  const fresh = page.getByRole('textbox', { name: 'Titre de la checklist' }).first();
  await expect(fresh).toBeFocused();
  await fresh.fill('Courses');
  await fresh.press('Enter');
  const mine = page.getByRole('article', { name: 'Checklist : Courses' });
  await mine.getByRole('textbox', { name: 'Ajouter une étape à Courses' }).fill('Café');
  await mine.getByRole('textbox', { name: 'Ajouter une étape à Courses' }).press('Enter');
  await expect.poll(async () => (await saved(page)).checklists.map(item => [item.title, item.source, item.items.length])).toEqual([['Courses', 'manual', 1], ['Soutenance', 'agent', 2]]);
  await mine.getByRole('button', { name: 'Supprimer la checklist Courses' }).click();
  await expect(mine).toHaveCount(0);
  // Everything is still there after a restart, and the search palette finds it.
  await page.reload();
  await reminders(page).click();
  await expect(page.getByRole('article', { name: 'Checklist : Soutenance' })).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.getByRole('dialog', { name: 'Rechercher' }).getByLabel('Rechercher une action').fill('mini shell');
  await expect(page.getByRole('dialog', { name: 'Rechercher' }).getByRole('button', { name: /Finir le Mini shell.*Rappel · demain à 18:30/ })).toBeVisible();
});

test('a reminder whose time has come is announced in the app and marked as announced', async ({ page }) => {
  await open(page, data => {
    data.reminders.push({ id: 'r1', title: 'Rendre le projet', at: `${day(0)}T00:00`, note: '', projectId: '', done: false, notified: false, createdAt: '' }, { id: 'r2', title: 'Plus tard', at: `${day(2)}T09:00`, note: '', projectId: '', done: false, notified: false, createdAt: '' });
    data.checklists.push({ id: 'c1', title: 'Soutenance', items: [{ id: 's1', text: 'Slides', done: false }], projectId: '', remindAt: `${day(0)}T00:00`, notified: false, createdAt: '', source: 'manual' });
  });
  const toasts = page.locator('.toast');
  await expect(toasts.filter({ hasText: 'Rappel : Rendre le projet' })).toBeVisible({ timeout: 8000 });
  await expect(toasts.filter({ hasText: 'Checklist à finir : Soutenance (1 étape)' })).toBeVisible();
  await expect.poll(async () => { const data = await saved(page); return [data.reminders.map(item => item.notified), data.checklists[0].notified]; }).toEqual([[true, false], true]);
  // « Voir » opens the page, where the reminder waits to be marked as done.
  await toasts.filter({ hasText: 'Rappel : Rendre le projet' }).getByRole('button', { name: 'Voir' }).click();
  await expect(page.getByRole('region', { name: 'En retard' })).toContainText('Rendre le projet');
  // Said once: nothing more after a restart.
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Outils' })).toBeVisible();
  await page.waitForTimeout(4500);
  await expect(page.locator('.toast')).toHaveCount(0);
});

test('the detail of a day in the activity map is never cut by its panel', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 620 });
  await open(page, data => {
    data.activity = { enabled: true, day: localDate(), apps: [{ name: 'ChatGPT', seconds: 300 }, { name: 'claude', seconds: 300 }, { name: 'Google Chrome', seconds: 240 }], history: [] };
    // A session on each of the last seven days: one of them sits on the first row of the map.
    for (let back = 0; back < 7; back++) { const at = new Date(); at.setDate(at.getDate() - back); at.setHours(12, 0, 0, 0); data.sessions.push({ id: `s${back}`, projectId: '', minutes: 16, at: at.toISOString() }); }
  });
  await page.getByRole('navigation', { name: 'Outils' }).getByRole('button', { name: 'Progression', exact: true }).click();
  const grid = page.locator('.progress-heatmap-grid');
  await grid.scrollIntoViewIfNeeded();
  const tip = page.getByRole('tooltip');
  // Every active day, wherever its row: the whole detail is inside the window, above every panel.
  const active = grid.locator('i:not(.heat-0):not(.heat-future)'), count = await active.count();
  expect(count).toBe(7);
  for (let index = 0; index < count; index++) {
    await active.nth(index).hover();
    await expect(tip).toContainText('16 min de focus · 1 session');
    const shape = await tip.evaluate(node => { const box = node.getBoundingClientRect(), style = getComputedStyle(node); return { top: box.top, bottom: box.bottom, left: box.left, right: box.right, open: node.matches(':popover-open'), position: style.position, width: innerWidth, height: innerHeight }; });
    expect(shape.open && shape.position === 'fixed').toBe(true);
    expect(shape.top).toBeGreaterThanOrEqual(8);
    expect(shape.bottom).toBeLessThanOrEqual(shape.height - 8);
    expect(shape.left).toBeGreaterThanOrEqual(8);
    expect(shape.right).toBeLessThanOrEqual(shape.width - 8);
    // It never covers the day it describes.
    const cell = (await active.nth(index).boundingBox())!;
    expect(shape.bottom <= cell.y || shape.top >= cell.y + cell.height).toBe(true);
  }
  // Today's detail lists the applications.
  await active.last().hover();
  await expect(tip).toContainText('Applications');
  await expect(tip).toContainText('Google Chrome');
  await page.mouse.move(5, 300);
  await expect(tip).toHaveCount(0);
});
