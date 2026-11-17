import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { initialWorkspace, now, ticketSchema, uid } from '../src/model';
import type { Workspace } from '../src/model';

test.use({ channel: 'msedge', viewport: { width: 1440, height: 1000 } });

async function seed(page: Page, data = initialWorkspace()) {
  await page.addInitScript(value => {
    if (!sessionStorage.getItem('epidesk-test-seeded')) {
      localStorage.setItem('epidesk-workspace', JSON.stringify(value));
      sessionStorage.setItem('epidesk-test-seeded', 'yes');
    }
  }, data);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Accueil', exact: true })).toBeVisible();
}
async function saved(page: Page, check: (data: Workspace) => boolean) {
  await expect.poll(async () => check(await page.evaluate(() => JSON.parse(localStorage.getItem('epidesk-workspace')!)))).toBeTruthy();
}
async function addModule(page: Page, title: string, credits: string, grade: string) {
  await page.locator('.progress-module-head').getByRole('button', { name: 'Ajouter', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Nouveau module' });
  await dialog.getByLabel('Module', { exact: true }).fill(title);
  await dialog.getByLabel('Crédits ECTS', { exact: true }).fill(credits);
  await dialog.getByLabel('Note / 4').fill(grade);
  await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(dialog).not.toBeVisible();
}

test('agents: CRUD local connectors, honest preview error, conversation persistence and endpoint validation', async ({ page }, testInfo) => {
  test.setTimeout(60000);
  const errors: string[] = [];
  const outbound: string[] = [];
  const appOrigin = new URL(testInfo.project.use.baseURL ?? process.env.EPIDESK_TEST_URL ?? 'http://127.0.0.1:1420').origin;
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', req => { if (!req.url().startsWith(appOrigin + '/') && !req.url().startsWith('data:')) outbound.push(req.url()); });
  await seed(page);
  await page.getByRole('navigation', { name: 'Outils' }).getByRole('button', { name: 'Agents', exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath('agents-welcome.png'), fullPage: true, animations: 'disabled' });
  await page.locator('.agent-provider-card').filter({ hasText: 'Ollama' }).click();
  let dialog = page.getByRole('dialog', { name: 'Nouvel agent' });
  await dialog.getByLabel('Nom', { exact: true }).fill('Ollama local');
  await dialog.getByLabel('Modèle', { exact: true }).fill('local-test-model');
  await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.locator('.agent-chat-head')).toContainText('Ollama local');
  await page.getByLabel('Message à l’agent').fill('Bonjour, test local.');
  await page.getByRole('button', { name: 'Envoyer le message', exact: true }).click();
  await expect(page.locator('.agent-transcript .agent-error')).toHaveText('Ouvre l’application de bureau pour discuter avec tes agents');
  await saved(page, data => data.conversations.length === 1 && data.conversations[0].messages[0].content === 'Bonjour, test local.');
  await page.reload();
  await page.getByRole('navigation', { name: 'Outils' }).getByRole('button', { name: 'Agents', exact: true }).click();
  await page.locator('.agent-history-item > button').first().click();
  await expect(page.locator('.agent-message-text')).toHaveText('Bonjour, test local.');
  await expect(page.getByRole('button', { name: 'Renvoyer ce message', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Configurer cet agent', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Configurer l’agent' });
  await dialog.getByLabel('Nom', { exact: true }).fill('Ollama labo');
  await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.locator('.agent-chat-head')).toContainText('Ollama labo');
  await page.getByRole('combobox', { name: 'Agent', exact: true }).click();
  await page.getByRole('option', { name: 'Ajouter un agent' }).click();
  dialog = page.getByRole('dialog', { name: 'Nouvel agent' });
  await dialog.getByRole('button', { name: 'Compatible', exact: true }).click();
  await dialog.getByLabel('Nom', { exact: true }).fill('LM Studio test');
  await dialog.getByLabel('Modèle', { exact: true }).fill('local-test-model');
  await dialog.getByLabel('Adresse API', { exact: true }).fill('http://example.com/v1');
  await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(dialog.locator('.agent-error')).toHaveText('HTTPS requis, sauf pour un serveur local.');
  await dialog.getByLabel('Adresse API', { exact: true }).fill('http://localhost:1234/v1');
  await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.locator('.agent-chat-head')).toContainText('LM Studio test');
  await saved(page, data => data.agents.length === 2);
  await page.screenshot({ path: testInfo.outputPath('agents-chat.png'), fullPage: true, animations: 'disabled' });
  await page.getByRole('button', { name: 'Supprimer cet agent', exact: true }).click();
  await page.getByRole('dialog', { name: 'Supprimer cet agent ?' }).getByRole('button', { name: 'Supprimer', exact: true }).click();
  await expect(page.locator('.agent-chat-head')).toContainText('Ollama labo');
  await page.locator('.agent-history-item').getByRole('button', { name: 'Supprimer Bonjour, test local.' }).click();
  await page.getByRole('dialog', { name: 'Supprimer cette conversation ?' }).getByRole('button', { name: 'Supprimer', exact: true }).click();
  await expect(page.locator('.agent-history-item')).toHaveCount(0);
  await page.getByRole('button', { name: 'Supprimer cet agent', exact: true }).click();
  await page.getByRole('dialog', { name: 'Supprimer cet agent ?' }).getByRole('button', { name: 'Supprimer', exact: true }).click();
  await expect(page.locator('.agent-provider-grid')).toBeVisible();
  await saved(page, data => data.agents.length === 0 && data.conversations.length === 0);
  expect(errors).toEqual([]);
  expect(outbound).toEqual([]);
});

test('progression: weighted GPA, official zero, range validation, editing and persistence', async ({ page }, testInfo) => {
  test.setTimeout(60000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await seed(page);
  await page.getByRole('button', { name: 'Progression', exact: true }).click();
  await page.getByRole('tab',{name:'GPA & modules',exact:true}).click();
  await page.locator('.progress-stat.official').click();
  let dialog = page.getByRole('dialog', { name: 'Mon suivi académique' });
  await dialog.getByLabel('GPA officiel / 4').fill('0');
  await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.locator('.progress-stat.official > strong')).toHaveText('0,00/ 4');
  await addModule(page, 'Programmation C', '6', '4');
  await addModule(page, 'Algorithmique', '3', '2');
  await expect(page.locator('.progress-stat.estimate > strong')).toHaveText('3,33/ 4');
  await addModule(page, 'Architecture', '3', '0');
  await expect(page.locator('.progress-stat.estimate > strong')).toHaveText('2,50/ 4');
  await page.locator('.progress-module-head').getByRole('button', { name: 'Ajouter', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Nouveau module' });
  await dialog.getByLabel('Module', { exact: true }).fill('Note invalide');
  await dialog.getByLabel('Note / 4').fill('4.01');
  await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(dialog).toBeVisible();
  expect(await dialog.getByLabel('Note / 4').evaluate((element: HTMLInputElement) => element.validity.rangeOverflow)).toBeTruthy();
  await dialog.getByRole('button', { name: 'Annuler', exact: true }).click();
  await expect(page.locator('.progress-module-table tbody tr')).toHaveCount(3);
  await page.getByRole('button', { name: 'Modifier Programmation C', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Modifier le module' });
  await dialog.getByLabel('Note / 4').fill('1');
  await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.locator('.progress-stat.estimate > strong')).toHaveText('1,00/ 4');
  await page.getByRole('button', { name: 'Supprimer Architecture', exact: true }).click();
  await page.getByRole('dialog', { name: 'Supprimer ce module ?' }).getByRole('button', { name: 'Confirmer', exact: true }).click();
  await expect(page.locator('.progress-stat.estimate > strong')).toHaveText('1,33/ 4');
  await saved(page, data => data.academics.officialGpa === 0 && data.academics.modules.length === 2 && data.academics.modules[0].grade === 1);
  await page.screenshot({ path: testInfo.outputPath('progression-desktop.png'), fullPage: true, animations: 'disabled' });
  await page.reload();
  await page.getByRole('button', { name: 'Progression', exact: true }).click();
  await page.getByRole('tab',{name:'GPA & modules',exact:true}).click();
  await expect(page.locator('.progress-stat.official > strong')).toHaveText('0,00/ 4');
  await expect(page.locator('.progress-stat.estimate > strong')).toHaveText('1,33/ 4');
  await page.setViewportSize({ width: 960, height: 720 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  await page.screenshot({ path: testInfo.outputPath('progression-compact.png'), fullPage: true, animations: 'disabled' });
  expect(errors).toEqual([]);
});

async function setTicketState(page: Page, label: string) {
  await page.getByRole('button', { name: 'Ouvrir Ticket XP', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Modifier le ticket' });
  await dialog.getByRole('combobox', { name: 'Statut', exact: true }).click();
  await dialog.getByRole('option', { name: label, exact: true }).click();
  await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(dialog).not.toBeVisible();
}

test('XP changes once per completed item and decreases after reopening', async ({ page }, testInfo) => {
  test.setTimeout(45000);
  const data = initialWorkspace();
  const projectId = uid();
  data.projects.push({ id: projectId, name: 'Projet XP', description: '', color: '#013AFB', icon: 'code', status: 'active', due: '', tags: [], repo: '', folder: '', createdAt: now() });
  data.tickets.push(ticketSchema.parse({ id: uid(), title: 'Ticket XP', description: '', projectId, status: 'todo', priority: 'medium', due: '', createdAt: now() }));
  data.sessions.push({ id: uid(), projectId, minutes: 30, at: now() });
  await seed(page, data);
  await page.getByRole('button', { name: 'Progression', exact: true }).click();
  await expect(page.locator('.progress-level-summary strong')).toHaveText('60 XP');
  await page.getByRole('button', { name: /^Tickets/ }).click();
  await setTicketState(page, 'Terminé');
  await page.getByRole('button', { name: 'Progression', exact: true }).click();
  await expect(page.locator('.progress-level-summary strong')).toHaveText('80 XP');
  await page.getByRole('button', { name: 'Projets', exact: true }).click();
  await page.locator('.project-card').filter({ hasText: 'Projet XP' }).click();
  await page.getByRole('button', { name: 'Modifier le projet', exact: true }).click();
  await page.getByRole('combobox', { name: 'État', exact: true }).click();
  await page.getByRole('option', { name: 'Terminé', exact: true }).click();
  await page.getByRole('dialog', { name: 'Modifier le projet' }).getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await page.getByRole('dialog', { name: 'Projet XP' }).getByRole('button', { name: 'Fermer', exact: true }).click();
  await page.getByRole('button', { name: 'Progression', exact: true }).click();
  await expect(page.locator('.progress-level-summary strong')).toHaveText('180 XP');
  await page.getByRole('tab',{name:'Badges',exact:true}).click();
  await expect(page.locator('.progress-badge-card.earned')).toHaveCount(2);
  await page.getByRole('button', { name: /^Tickets/ }).click();
  await setTicketState(page, 'À faire');
  await page.getByRole('button', { name: 'Progression', exact: true }).click();
  await expect(page.locator('.progress-level-summary strong')).toHaveText('160 XP');
  await page.getByRole('button', { name: /^Tickets/ }).click();
  await setTicketState(page, 'Terminé');
  await page.getByRole('button', { name: 'Progression', exact: true }).click();
  await expect(page.locator('.progress-level-summary strong')).toHaveText('180 XP');
  await page.screenshot({ path: testInfo.outputPath('progression-xp.png'), fullPage: true, animations: 'disabled' });
});
