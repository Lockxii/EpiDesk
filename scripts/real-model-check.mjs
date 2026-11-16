// Check of the local chat with the real llama-server and the real Bonsai model, on the isolated test build
// (identifier fr.epidesk.dev, see scripts/native-check.mjs for how to build and start it with the debugging port).
// Downloads the model through the app itself if it is not there yet (2.56 GB), then talks to it.
//   node scripts/real-model-check.mjs
import { chromium, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const dataDir = path.join(process.env.APPDATA, 'fr.epidesk.dev');
const MODEL = 'Ternary-Bonsai-2-9B-Q2_0.gguf';
// A fresh data folder has no workspace.json until the first change is saved.
const workspace = () => { try { return JSON.parse(fs.readFileSync(path.join(dataDir, 'workspace.json'), 'utf8')); } catch { return {}; } };
const log = line => console.log(`[${new Date().toLocaleTimeString('fr-FR')}] ${line}`);

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.EPIDESK_CDP_PORT || '9333'}`);
const page = browser.contexts()[0].pages().find(candidate => candidate.url().includes('tauri.localhost')) ?? browser.contexts()[0].pages()[0];
const invoke = (command, args = {}) => page.evaluate(([name, payload]) => window.__TAURI_INTERNALS__.invoke(name, payload), [command, args]);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
let failed = false;
try {
  await expect(page.getByRole('navigation', { name: 'Outils' })).toBeVisible({ timeout: 20000 });
  expect(await invoke('media_folder')).toContain('fr.epidesk.dev');
  let status = await invoke('local_status');
  log(`moteur : ${status.server} · version ${status.version}`);
  expect(status.server).toContain('llama-server');

  if (!status.models.some(model => model.name === MODEL)) {
    log(`téléchargement de ${MODEL}…`);
    await page.evaluate(file => { window.__download = 'running'; window.__TAURI_INTERNALS__.invoke('local_download', { file }).then(() => { window.__download = 'done'; }, error => { window.__download = `error: ${error}`; }); }, MODEL);
    const started = Date.now(); let last = 0;
    for (;;) {
      await page.waitForTimeout(2000);
      const state = await page.evaluate(() => window.__download);
      status = await invoke('local_status');
      if (status.download && Date.now() - last > 15000) { last = Date.now(); log(`  ${(status.download.received / 1e9).toFixed(2)} / ${(status.download.total / 1e9).toFixed(2)} Go`); }
      if (state !== 'running') { log(`téléchargement : ${state} en ${Math.round((Date.now() - started) / 1000)} s`); if (state !== 'done') throw new Error(state); break; }
      if (Date.now() - started > 40 * 60_000) throw new Error('téléchargement trop long');
    }
    status = await invoke('local_status');
  }
  const file = status.models.find(model => model.name === MODEL);
  log(`modèle : ${file.name} · ${(file.size / 1e9).toFixed(2)} Go`);

  await page.getByRole('navigation', { name: 'Outils' }).getByRole('button', { name: 'Agents', exact: true }).click();
  if (!workspace().agents?.length) {
    await page.locator('.agent-provider-card').filter({ hasText: 'Local' }).click();
    const dialog = page.getByRole('dialog', { name: 'Nouvel agent' });
    await expect(dialog.getByRole('radio', { name: /Bonsai 2 · 9B/ })).toHaveAttribute('aria-checked', 'true');
    await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  }
  await expect(page.locator('.agent-chat-head')).toContainText('Bonsai');

  const ask = async (text, { stopAfter = 0 } = {}) => {
    const before = workspace().conversations?.[0]?.messages.length ?? 0;
    await page.getByLabel('Message à l’agent').fill(text);
    const sent = Date.now();
    await page.getByLabel('Message à l’agent').press('Enter');
    // One read of the page per step, without waiting for elements that may never appear.
    const look = () => page.evaluate(() => ({ written: document.querySelector('.agent-message.is-writing .agent-markdown')?.textContent?.length ?? 0, status: document.querySelector('.agent-thinking')?.textContent?.trim() || '', failure: document.querySelector('.agent-transcript .agent-error')?.textContent || '', busy: !!document.querySelector('.agent-send.is-stop') }));
    const statuses = new Set(), growth = [];
    let first = 0, stopped = false;
    for (;;) {
      const state = await look();
      if (state.status) statuses.add(state.status);
      if (state.failure) throw new Error(`erreur affichée : ${state.failure}`);
      if (state.written && !first) first = Date.now();
      if (state.written && growth.at(-1) !== state.written) growth.push(state.written);
      if (first && stopAfter && !stopped && Date.now() - first > stopAfter) { stopped = true; await page.getByRole('button', { name: 'Arrêter la réponse' }).click(); }
      if (!state.busy && Date.now() - sent > 500) break;
      if (Date.now() - sent > 6 * 60_000) throw new Error('pas de fin de réponse après 6 minutes');
      await page.waitForTimeout(100);
    }
    const done = Date.now();
    if (!first) first = done;
    await expect.poll(() => workspace().conversations?.[0]?.messages.length ?? 0, { timeout: 10000 }).toBe(before + 2);
    const answer = workspace().conversations[0].messages.at(-1).content;
    return { statuses: [...statuses], firstWord: (first - sent) / 1000, writing: (done - first) / 1000, characters: answer.length, answer, steps: growth.length };
  };

  const cold = await ask('Explique en deux phrases ce qu’est un pointeur en C.');
  log(`1er message (modèle à charger) : états ${JSON.stringify(cold.statuses)} · premier mot après ${cold.firstWord.toFixed(1)} s · ${cold.characters} caractères en ${cold.writing.toFixed(1)} s, affichés en ${cold.steps} étapes`);
  log(`  réponse : ${cold.answer.replace(/\s+/g, ' ').slice(0, 400)}`);
  const warm = await ask('Écris une fonction C qui inverse une chaîne de caractères sur place, avec un court commentaire.');
  log(`2e message (modèle chargé) : premier mot après ${warm.firstWord.toFixed(1)} s · ${warm.characters} caractères en ${warm.writing.toFixed(1)} s (${(warm.characters / Math.max(0.1, warm.writing)).toFixed(0)} car./s), affichés en ${warm.steps} étapes`);
  log(`  réponse : ${warm.answer.replace(/\s+/g, ' ').slice(0, 400)}`);
  await expect(page.locator('.agent-message.assistant .agent-code pre').last()).toBeVisible();
  const stopped = await ask('Raconte une histoire d’environ 400 mots sur un étudiant qui apprend le C.', { stopAfter: 2500 });
  log(`arrêt en cours de réponse : ${stopped.characters} caractères gardés`);
  await page.screenshot({ path: path.join(process.cwd(), 'test-results', 'native', 'real-model-chat.png') });

  status = await invoke('local_status');
  log(`chargé en mémoire : ${status.running}`);
  const engineLog = fs.readFileSync(path.join(dataDir, 'local-ai.log'), 'utf8');
  for (const line of engineLog.split('\n').filter(line => /offload|using device|no usable GPU|model size|\berror\b|failed|eval time|Flash Attention/i.test(line)).slice(0, 30)) log(`  journal : ${line.trim().slice(0, 220)}`);
  await invoke('local_stop');
  log(errors.length ? `erreurs de page : ${errors.join(' | ')}` : 'aucune erreur de page');
} catch (error) {
  failed = true;
  log(`ÉCHEC : ${String(error.message || error).split('\n')[0]}`);
  try { log(`journal du moteur (fin) : ${fs.readFileSync(path.join(dataDir, 'local-ai.log'), 'utf8').split('\n').filter(Boolean).slice(-12).join(' ⏎ ').slice(0, 1500)}`); } catch { /* pas de journal */ }
} finally { await browser.close().catch(() => {}); }
process.exit(failed ? 1 : 0);
