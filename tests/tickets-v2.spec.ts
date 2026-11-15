import { test, expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { initialWorkspace, ticketSchema } from '../src/model';

function fixture() {
  const data = initialWorkspace();
  data.profile.name = 'Alex';
  data.projects = [{ id: 'project-c', name: 'Piscine C', description: '', color: '#013AFB', icon: 'terminal', status: 'active', due: '', tags: ['C'], repo: '', folder: '', createdAt: '2026-11-06T12:00:00Z' }];
  data.tickets = [
    { id: 'a', title: 'Configurer le dépôt', status: 'todo', order: 0 },
    { id: 'b', title: 'Écrire les tests', status: 'todo', order: 1 },
    { id: 'c', title: 'Relire la documentation', status: 'todo', order: 2 },
    { id: 'd', title: 'Parser les arguments', status: 'doing', order: 0 },
    { id: 'e', title: 'Installer Linux', status: 'done', order: 0 },
  ].map(t => ticketSchema.parse({ ...t, description: '', projectId: 'project-c', priority: 'medium', due: '', createdAt: '2026-11-06T12:00:00Z' }));
  return data;
}

async function navigate(page: Page) {
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('button', { name: /^Tickets/ }).click();
  await expect(page.getByRole('heading', { name: 'Tickets', exact: true })).toBeVisible();
}

async function ticketState(page: Page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('epidesk-workspace') || '{}').tickets as { id: string; status: string; order: number; title: string; projectId: string; color: string; labels: string[]; checklist: { text: string; done: boolean }[] }[]);
}

async function drag(page: Page, source: Locator, destination: Locator, bottom = false, cancel = false) {
  await expect(source).toBeVisible();
  const from = await source.getByRole('button', { name: /^Déplacer/ }).boundingBox();
  const to = await destination.boundingBox();
  if (!from || !to) throw new Error('Carte ou destination absente');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2 + 10, { steps: 3 });
  await page.mouse.move(to.x + to.width / 2, to.y + (bottom ? to.height - 7 : to.height / 2), { steps: 15 });
  await expect(page.locator('.tb-drag-overlay')).toBeVisible();
  if (cancel) await page.keyboard.press('Escape');
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(data => {
    if (!localStorage.getItem('epidesk-workspace')) localStorage.setItem('epidesk-workspace', JSON.stringify(data));
  }, fixture());
});

test('dragging reorders cards, changes columns and persists after reload', async ({ page }) => {
  await navigate(page);
  await drag(page, page.getByTestId('ticket-card-a'), page.getByTestId('ticket-card-c'), true);
  await expect.poll(async () => (await ticketState(page)).filter(t => t.status === 'todo').sort((a, b) => a.order - b.order).map(t => t.id)).toEqual(['b', 'c', 'a']);
  await drag(page, page.getByTestId('ticket-card-b'), page.getByTestId('ticket-drop-doing'), true);
  await expect(page.getByTestId('ticket-column-doing').getByTestId('ticket-card-b')).toBeVisible();
  await expect.poll(async () => (await ticketState(page)).find(t => t.id === 'b')?.status).toBe('doing');
  await page.reload();
  await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('button', { name: /^Tickets/ }).click();
  await expect(page.getByTestId('ticket-column-doing').getByTestId('ticket-card-b')).toBeVisible();
  expect(await page.getByTestId('ticket-column-todo').locator('.tb-card').evaluateAll(cards => cards.map(c => c.getAttribute('data-testid')))).toEqual(['ticket-card-c', 'ticket-card-a']);
});

test('escape cancels a drag without persisting its provisional state', async ({ page }) => {
  await navigate(page);
  await drag(page, page.getByTestId('ticket-card-a'), page.getByTestId('ticket-drop-review'), false, true);
  await expect(page.getByTestId('ticket-column-todo').getByTestId('ticket-card-a')).toBeVisible();
  await expect(page.getByTestId('ticket-column-review').locator('.tb-card')).toHaveCount(0);
  expect((await ticketState(page)).find(t => t.id === 'a')?.status).toBe('todo');
});

test('custom dropdowns offer keyboard moves; detail edits retain labels and checklist', async ({ page }) => {
  await navigate(page);
  await page.getByRole('button', { name: 'Ouvrir Écrire les tests', exact: true }).click();
  await page.getByLabel('Description', { exact: true }).fill('Couvrir les arguments invalides.');
  await page.getByRole('button', { name: 'Échéance', exact: true }).click();
  const calendar = page.getByRole('dialog', { name: 'Calendrier : Échéance', exact: true });
  await calendar.getByRole('button', { name: 'Choisir le mois et l’année', exact: true }).click();
  await calendar.getByRole('spinbutton', { name: 'Année', exact: true }).fill('2027');
  await calendar.getByRole('button', { name: 'févr.', exact: true }).click();
  await calendar.getByRole('gridcell', { name: 'lundi 8 février 2027', exact: true }).click();
  await page.getByLabel('Étiquettes', { exact: true }).fill('Tests');
  await page.getByRole('button', { name: 'Ajouter l’étiquette', exact: true }).click();
  await page.getByLabel('Checklist', { exact: true }).fill('Valider les erreurs');
  await page.getByRole('button', { name: 'Ajouter la tâche', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Terminer Valider les erreurs' }).check();
  await page.getByRole('button', { name: 'Couleur du ticket', exact: true }).click();
  await page.getByRole('button', { name: 'Couleur #bc74e9', exact: true }).click();
  const state = page.getByRole('combobox', { name: 'Statut', exact: true });
  await state.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(state).toContainText('En revue');
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.getByTestId('ticket-column-review').getByTestId('ticket-card-b')).toBeVisible();
  await expect.poll(async () => (await ticketState(page)).find(t => t.id === 'b')?.labels).toEqual(['Tests']);
  const saved = (await ticketState(page)).find(t => t.id === 'b');
  expect(saved?.color).toBe('#bc74e9');
  expect(saved?.checklist).toEqual([{ id: expect.any(String), text: 'Valider les erreurs', done: true }]);
  await page.getByRole('button', { name: 'Ouvrir Relire la documentation', exact: true }).click();
  const position = page.getByRole('combobox', { name: 'Position', exact: true });
  await position.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect.poll(async () => (await ticketState(page)).filter(t => t.status === 'todo').sort((a, b) => a.order - b.order).map(t => t.id)).toEqual(['c', 'a']);
});

test('quick add respects project filters and the board stays inside the light layout', async ({ page }) => {
  await page.addInitScript(() => {
    const data = JSON.parse(localStorage.getItem('epidesk-workspace') || 'null');
    if (data) { data.settings.theme = 'light'; localStorage.setItem('epidesk-workspace', JSON.stringify(data)); }
  });
  await navigate(page);
  await page.getByRole('combobox', { name: 'Filtrer par projet', exact: true }).click();
  await page.getByRole('option', { name: 'Piscine C', exact: true }).click();
  await page.getByRole('button', { name: 'Ajouter un ticket : En cours', exact: true }).click();
  await page.getByLabel('Titre du ticket', { exact: true }).fill('Corriger le Makefile');
  await page.getByLabel('Titre du ticket', { exact: true }).press('Enter');
  await expect(page.getByTestId('ticket-column-doing').getByRole('button', { name: 'Ouvrir Corriger le Makefile' })).toBeVisible();
  await expect.poll(async () => (await ticketState(page)).find(t => t.title === 'Corriger le Makefile')?.projectId).toBe('project-c');
  await page.getByRole('button', { name: 'Annuler l’ajout' }).click();
  await page.getByRole('textbox', { name: 'Rechercher des tickets', exact: true }).fill('Makefile');
  await expect(page.locator('.tb-card')).toHaveCount(1);
  await page.getByRole('button', { name: 'Réinitialiser', exact: true }).click();
  await page.setViewportSize({ width: 1024, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.screenshot({ path: '../qa/tickets-v2-light.png', fullPage: true, animations: 'disabled' });
});
