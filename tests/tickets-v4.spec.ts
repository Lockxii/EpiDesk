import { test, expect } from '@playwright/test';
import { initialWorkspace, ticketSchema } from '../src/model';

test.beforeEach(async ({ page }) => {
  const data = initialWorkspace();
  data.profile.name = 'Alex';
  data.tickets = [ticketSchema.parse({ id: 'sample', title: 'Construire le parser du minishell', description: 'Gérer les arguments et les redirections.\nPrévoir les cas limites avant la soutenance.', status: 'doing', priority: 'high', projectId: data.projects[0]?.id || '', due: '2027-02-08', createdAt: '2026-11-07T10:00:00Z', color: '#7b9cff', labels: ['C', 'Piscine'], checklist: [{ id: 'task-1', text: 'Découper la ligne de commande', done: true }, { id: 'task-2', text: 'Tester les redirections', done: false }] })];
  await page.setViewportSize({ width: 1024, height: 700 });
  await page.addInitScript(value => { if (!localStorage.getItem('epidesk-workspace')) localStorage.setItem('epidesk-workspace', JSON.stringify(value)); }, data);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('button', { name: 'Tickets', exact: true }).click();
});

test('ticket sheet keeps actions visible and uses the custom palette without a native color input', async ({ page }) => {
  await page.getByRole('button', { name: 'Ouvrir Construire le parser du minishell', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Modifier le ticket', exact: true });
  await expect(dialog.getByRole('textbox', { name: 'Titre', exact: true })).toHaveValue('Construire le parser du minishell');
  await page.screenshot({ path: '../qa/ticket-v4-sheet-dark.png', animations: 'disabled' });
  const footer = await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).boundingBox();
  expect(footer!.y + footer!.height).toBeLessThan(700);
  await expect(dialog.locator('input[type="color"]')).toHaveCount(0);
  await page.screenshot({ path: '../qa/ticket-v4-sheet-dark.png', animations: 'disabled' });
  await page.getByRole('button', { name: 'Couleur du ticket', exact: true }).click();
  const palette = page.getByRole('dialog', { name: 'Couleur du ticket', exact: true });
  await expect(palette).toBeVisible();
  await page.screenshot({ path: '../qa/ticket-v4-palette-dark.png', animations: 'disabled' });
  await palette.getByRole('textbox', { name: 'Code hexadécimal', exact: true }).fill('#4455aa');
  await palette.getByRole('button', { name: 'Appliquer', exact: true }).click();
  await dialog.getByRole('tab', { name: /^Commentaires/ }).click();
  await dialog.getByRole('textbox', { name: 'Nouveau commentaire', exact: true }).fill('Le parser est prêt pour la revue.');
  await dialog.getByRole('button', { name: 'Publier', exact: true }).click();
  await expect(dialog.locator('.tb-comment-body p')).toHaveText('Le parser est prêt pour la revue.');
  const after = await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).boundingBox();
  expect(Math.abs(after!.y - footer!.y)).toBeLessThan(1);
  await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('epidesk-workspace') || '{}').tickets[0].color)).toBe('#4455aa');
  await page.reload();
  await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('button', { name: 'Tickets', exact: true }).click();
  await page.getByRole('button', { name: 'Ouvrir Construire le parser du minishell', exact: true }).click();
  await page.getByRole('tab', { name: /^Commentaires/ }).click();
  await expect(page.locator('.tb-comment-body p')).toHaveText('Le parser est prêt pour la revue.');
});

test('new ticket has a compact white sheet and can be created with labels and a checklist', async ({ page }) => {
  await page.evaluate(() => { const data = JSON.parse(localStorage.getItem('epidesk-workspace') || '{}'); data.settings.theme = 'light'; localStorage.setItem('epidesk-workspace', JSON.stringify(data)); });
  await page.reload();
  await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('button', { name: 'Tickets', exact: true }).click();
  await page.getByRole('button', { name: 'Nouveau ticket', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Nouveau ticket', exact: true });
  await dialog.getByRole('textbox', { name: 'Titre', exact: true }).fill('Préparer la soutenance du minishell');
  await dialog.getByRole('textbox', { name: 'Description', exact: true }).fill('Rassembler les tests et préparer une démonstration de cinq minutes.');
  await dialog.getByLabel('Étiquettes', { exact: true }).fill('Soutenance');
  await dialog.getByRole('button', { name: 'Ajouter l’étiquette', exact: true }).click();
  await dialog.getByLabel('Checklist', { exact: true }).fill('Vérifier les cas limites');
  await dialog.getByRole('button', { name: 'Ajouter la tâche', exact: true }).click();
  await page.screenshot({ path: '../qa/ticket-v4-create-light.png', animations: 'disabled' });
  const bounds = await dialog.getByRole('button', { name: 'Créer le ticket', exact: true }).boundingBox();
  expect(bounds!.y + bounds!.height).toBeLessThan(700);
  await dialog.getByRole('button', { name: 'Créer le ticket', exact: true }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('epidesk-workspace') || '{}').tickets.length)).toBe(2);
});
