// End-to-end check of the desktop app on Windows, driven through WebView2's debugging port.
// It never touches the real data: the app must be built with the identifier fr.epidesk.dev, and the "engine" is
// scripts/fake-llama-server.rs (same command line as llama-server, canned streamed answer).
//
//   npm run tauri -- build --debug --no-bundle --config "{\"identifier\":\"fr.epidesk.dev\"}"
//   rustc -O scripts/fake-llama-server.rs -o %APPDATA%\fr.epidesk.dev\runtime\llama-server.exe
//   (create %APPDATA%\fr.epidesk.dev\models\Ternary-Bonsai-2-9B-Q2_0.gguf starting with the bytes "GGUF")
//   set WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333 && src-tauri\target\debug\epidesk.exe
//   node scripts/native-check.mjs            (then relaunch the app and run: node scripts/native-check.mjs second)
//   node scripts/native-check.mjs context    (on a fresh data folder: what the local agent is told about the workspace)
import { chromium, expect } from '@playwright/test';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const phase = process.argv[2] || 'first';
const dataDir = path.join(process.env.APPDATA, 'fr.epidesk.dev');
const shots = process.env.EPIDESK_SHOTS || path.join(process.cwd(), 'test-results', 'native');
const MODEL = 'Ternary-Bonsai-2-9B-Q2_0.gguf';
fs.mkdirSync(shots, { recursive: true });
const workspace = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'workspace.json'), 'utf8'));
// Number of stand-in engines currently running (as text). PowerShell exits with 1 when there is none.
const engines = () => execSync('powershell -NoProfile -Command "$found = @(Get-Process llama-server -ErrorAction SilentlyContinue | Where-Object { $_.Path -like \'*fr.epidesk.dev*\' }); Write-Output $found.Count; exit 0"').toString().trim();
const results = [];
async function step(name, run) {
  try { const detail = await run(); results.push(`ok    ${name}${detail ? ` — ${detail}` : ''}`); }
  catch (error) { results.push(`FAIL  ${name} — ${String(error.message || error).split('\n')[0]}`); throw error; }
}

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.EPIDESK_CDP_PORT || '9333'}`);
const page = browser.contexts()[0].pages().find(candidate => candidate.url().includes('tauri.localhost')) ?? browser.contexts()[0].pages()[0];
const invoke = (command, args = {}) => page.evaluate(([name, payload]) => window.__TAURI_INTERNALS__.invoke(name, payload), [command, args]);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
const nav = (group, name) => page.getByRole('navigation', { name: group }).getByRole('button', { name, exact: true }).click();
const send = async (scope, text) => { await scope.getByLabel('Message à l’agent').fill(text); await scope.getByLabel('Message à l’agent').press('Enter'); };

try {
  await step('app is the desktop build with isolated data', async () => {
    await expect(page.getByRole('navigation', { name: 'Outils' })).toBeVisible({ timeout: 20000 });
    expect(await page.evaluate(() => typeof window.__TAURI_INTERNALS__)).toBe('object');
    const folder = await invoke('media_folder');
    expect(folder).toContain('fr.epidesk.dev');
    return folder;
  });

  if (phase === 'first') {
    await step('a pasted image becomes a file and the note only keeps its name', async () => {
      await nav('Navigation principale', 'Notes');
      await page.getByRole('button', { name: 'Nouvelle note', exact: true }).click();
      await page.getByLabel('Titre de la note').fill('Note avec image');
      const body = page.getByRole('textbox', { name: 'Contenu de la note' });
      await body.fill('Texte avant image');
      await body.press('End'); await body.press('Enter');
      await body.evaluate(element => { const canvas = document.createElement('canvas'); canvas.width = 900; canvas.height = 500; const context = canvas.getContext('2d'); context.fillStyle = '#013afb'; context.fillRect(0, 0, 900, 500); const bytes = Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]), char => char.charCodeAt(0)); const transfer = new DataTransfer(); transfer.items.add(new File([bytes], 'capture.png', { type: 'image/png' })); element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true })); });
      const image = body.locator('img[data-media]');
      await expect(image).toHaveCount(1);
      await expect.poll(() => image.evaluate(img => img.complete && img.naturalWidth)).toBe(900);
      expect(await image.getAttribute('src')).toMatch(/^http:\/\/asset\.localhost\//);
      await expect.poll(() => { try { return workspace().notes[0]?.body || ''; } catch { return ''; } }, { timeout: 10000 }).toContain('data-media="');
      const saved = workspace().notes[0].body;
      expect(saved).not.toContain('data:image');
      expect(saved).not.toContain('asset.localhost');
      const files = fs.readdirSync(path.join(dataDir, 'media')).filter(name => /^[a-f0-9]{32}\.webp$/.test(name));
      expect(files.length).toBe(1);
      return `${files[0]}, workspace.json ${fs.statSync(path.join(dataDir, 'workspace.json')).size} octets`;
    });

    await step('the image is still shown after a reload, and a second save creates the dated copies', async () => {
      await page.getByLabel('Titre de la note').fill('Note avec image (v2)');
      await expect.poll(() => workspace().notes[0].title).toBe('Note avec image (v2)');
      await page.reload();
      await nav('Navigation principale', 'Notes');
      const image = page.getByRole('textbox', { name: 'Contenu de la note' }).locator('img[data-media]');
      await expect.poll(() => image.evaluate(img => img.complete && img.naturalWidth)).toBe(900);
      const backups = await invoke('list_backups');
      expect(backups.map(item => item.name)).toContain('workspace.previous.json');
      expect(backups.some(item => /^workspace-\d{4}-\d{2}-\d{2}\.json$/.test(item.name))).toBe(true);
      expect((await invoke('read_backup', { name: 'workspace.previous.json' })).version).toBe(1);
      await page.screenshot({ path: path.join(shots, 'note-image.png') });
      return backups.map(item => item.name).join(', ');
    });

    await step('an exported workspace carries the image inline again', async () => {
      const inline = await invoke('read_media', { name: fs.readdirSync(path.join(dataDir, 'media')).find(name => name.endsWith('.webp')) });
      expect(inline).toMatch(/^data:image\/webp;base64,/);
      return `${inline.length} caractères`;
    });

    await step('the local engine and the model are detected', async () => {
      const status = await invoke('local_status');
      expect(status.server).toContain('llama-server');
      expect(status.version).toContain('9999');
      expect(status.models.map(model => model.name)).toEqual([MODEL]);
      expect(status.running).toBeNull();
      return `${status.server} · version ${status.version}`;
    });

    await step('a local agent is created from the interface', async () => {
      await nav('Outils', 'Agents');
      await page.locator('.agent-provider-card').filter({ hasText: 'Local' }).click();
      const dialog = page.getByRole('dialog', { name: 'Nouvel agent' });
      await expect(dialog.locator('.local-row')).toContainText('Trouvé');
      await expect(dialog.getByRole('radio', { name: /Bonsai 2 · 9B/ })).toHaveAttribute('aria-checked', 'true');
      await dialog.screenshot({ path: path.join(shots, 'local-agent-editor.png') });
      await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
      await expect(page.locator('.agent-chat-head')).toContainText('Bonsai');
      await expect.poll(() => workspace().agents.map(agent => `${agent.provider}:${agent.model}`)).toEqual([`local:${MODEL}`]);
    });

    await step('sending a message starts the engine and the answer streams in', async () => {
      expect(engines()).toBe('0');
      await send(page, 'Bonjour, tu es là ?');
      await expect(page.locator('.agent-thinking')).toContainText(/Démarrage du modèle|Chargement du modèle|Envoi/);
      const writing = page.locator('.agent-message.is-writing');
      await expect(writing).toBeVisible({ timeout: 20000 });
      const partial = await writing.innerText();
      await expect(page.locator('.agent-message.assistant:not(.is-writing) .agent-markdown')).toContainText('Fin de la réponse.', { timeout: 20000 });
      expect(partial).not.toContain('Fin de la réponse.');
      const answer = page.locator('.agent-message.assistant .agent-markdown').last();
      await expect(answer.locator('h4')).toHaveText('Réponse du faux moteur');
      await expect(answer.locator('li')).toHaveCount(2);
      await expect(answer.locator('.agent-code pre')).toHaveText('int x = 1;');
      await expect.poll(() => workspace().conversations[0]?.messages.length).toBe(2);
      expect(workspace().conversations[0].messages[1].content).toContain('Fin de la réponse.');
      expect(engines()).toBe('1');
      expect((await invoke('local_status')).running).toBe(MODEL);
      const request = fs.readFileSync(path.join(dataDir, 'runtime', 'requests.log'), 'utf8');
      expect(request).toContain('"enable_thinking":false'); expect(request).toContain('"presence_penalty":1.5'); expect(request).toContain('"stream":true');
      const args = fs.readFileSync(path.join(dataDir, 'runtime', 'arguments.log'), 'utf8').split('\n');
      expect(args.slice(args.indexOf('--host'), args.indexOf('--host') + 2)).toEqual(['--host', '127.0.0.1']);
      await page.screenshot({ path: path.join(shots, 'local-chat.png') });
      return `première vue partielle : « ${partial.replace(/\s+/g, ' ').trim().slice(0, 40)}… »`;
    });

    await step('stopping keeps the part already written, and the engine is reused', async () => {
      await send(page, 'Encore une fois');
      await expect(page.locator('.agent-message.is-writing')).toBeVisible({ timeout: 10000 });
      await page.getByRole('button', { name: 'Arrêter la réponse' }).click();
      await expect(page.getByRole('button', { name: 'Envoyer le message', exact: true })).toBeVisible();
      await expect.poll(() => workspace().conversations[0].messages.length).toBe(4);
      const stopped = workspace().conversations[0].messages[3].content;
      expect(stopped.length).toBeGreaterThan(0);
      expect(stopped).not.toContain('Fin de la réponse.');
      expect(engines()).toBe('1');
      return `gardé : « ${stopped.replace(/\s+/g, ' ').slice(0, 40)} »`;
    });

    await step('the quick chat answers from another page', async () => {
      await nav('Navigation principale', 'Accueil');
      await page.keyboard.press('Control+j');
      const panel = page.getByRole('dialog', { name: 'Chat rapide' });
      await panel.getByRole('button', { name: 'Nouvelle discussion' }).click();
      await send(panel, 'Depuis le chat rapide');
      await expect(panel.locator('.agent-message.assistant:not(.is-writing) .agent-markdown')).toContainText('Fin de la réponse.', { timeout: 20000 });
      await page.screenshot({ path: path.join(shots, 'quick-chat.png') });
      await expect.poll(() => workspace().conversations.length).toBe(2);
      await panel.getByRole('button', { name: 'Fermer le chat rapide' }).click();
    });

    await step('unloading the model stops the engine', async () => {
      await invoke('local_stop');
      await expect.poll(() => engines()).toBe('0');
      expect((await invoke('local_status')).running).toBeNull();
    });

    await step('a desktop notification can be sent', async () => { await invoke('notify', { title: 'EpiDesk (test de développement)', body: 'Vérification des notifications.' }); });

    await step('closing the window ends the app cleanly', async () => {
      await nav('Outils', 'Agents');
      await send(page, 'Dernier message avant fermeture');
      await expect(page.locator('.agent-message.is-writing')).toBeVisible({ timeout: 20000 });
      expect(engines()).toBe('1');
      await page.evaluate(() => { void window.__TAURI_INTERNALS__.invoke('plugin:window|destroy', { label: 'main' }); }).catch(() => {});
      await expect.poll(() => engines(), { timeout: 10000 }).toBe('0');
    });
  } else if (phase === 'context') {
    const requests = () => fs.readFileSync(path.join(dataDir, 'runtime', 'requests.log'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
    await step('the local agent receives a summary of the workspace with each message', async () => {
      await nav('Navigation principale', 'Tickets');
      await page.locator('.tb-add-card').first().click();
      for (const title of ['Écrire le parser du mini shell', 'Corriger la fuite mémoire']) { await page.getByLabel('Titre du ticket').fill(title); await page.getByLabel('Titre du ticket').press('Enter'); }
      await page.getByLabel('Titre du ticket').press('Escape');
      await expect.poll(() => { try { return workspace().tickets.length; } catch { return 0; } }).toBe(2);
      await nav('Outils', 'Agents');
      await page.locator('.agent-provider-card').filter({ hasText: 'Local' }).click();
      const dialog = page.getByRole('dialog', { name: 'Nouvel agent' });
      await expect(dialog.getByRole('switch', { name: 'Connaît mon espace EpiDesk' })).toBeChecked();
      // The installed model is selected once the list has loaded: wait for it before saving.
      await expect(dialog.getByRole('radio', { name: /Bonsai 2 · 9B/ })).toHaveAttribute('aria-checked', 'true');
      await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
      await expect(page.locator('.agent-compose-caption')).toContainText('voit tes projets, tickets, agenda et notes');
      await send(page, 'tu peux voir mes projets / tickets ?');
      await expect(page.locator('.agent-message.assistant:not(.is-writing) .agent-markdown')).toContainText('Fin de la réponse.', { timeout: 30000 });
      const request = requests().at(-1), system = request.messages[0];
      expect(system.role).toBe('system');
      expect(system.content).toContain('Tu es un mentor informatique.');
      expect(system.content).toContain('--- Espace EpiDesk de l’utilisateur (lecture seule) ---');
      expect(system.content).toContain('Tickets ouverts (2) :');
      expect(system.content).toContain('- Écrire le parser du mini shell [À faire] · priorité normale');
      expect(system.content).toContain('- Corriger la fuite mémoire [À faire]');
      expect(request.messages.at(-1)).toEqual({ role: 'user', content: 'tu peux voir mes projets / tickets ?' });
      // The summary travels with the request only: the saved conversation keeps what the user typed.
      await expect.poll(() => workspace().conversations?.[0]?.messages.length).toBe(2);
      expect(JSON.stringify(workspace().conversations)).not.toContain('Espace EpiDesk');
      return `${system.content.length} caractères d’instructions`;
    });
    await step('a change in the workspace reaches the next message, and the switch turns the summary off', async () => {
      await nav('Navigation principale', 'Tickets');
      await page.locator('.tb-add-card').first().click();
      await page.getByLabel('Titre du ticket').fill('Rendre le projet'); await page.getByLabel('Titre du ticket').press('Enter'); await page.getByLabel('Titre du ticket').press('Escape');
      await nav('Outils', 'Agents');
      // Coming back to the page starts a new discussion: reopen the one in progress.
      await page.locator('.agent-history-item > button').first().click();
      await send(page, 'et maintenant ?');
      await expect.poll(() => workspace().conversations[0].messages.length, { timeout: 30000 }).toBe(4);
      expect(requests().at(-1).messages[0].content).toContain('Tickets ouverts (3) :');
      expect(requests().at(-1).messages[0].content).toContain('- Rendre le projet [À faire]');
      await page.getByRole('button', { name: 'Configurer cet agent', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Configurer l’agent' });
      await dialog.getByRole('switch', { name: 'Connaît mon espace EpiDesk' }).uncheck();
      await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
      await expect(page.locator('.agent-compose-caption')).toHaveCount(0);
      await send(page, 'sans contexte');
      await expect.poll(() => workspace().conversations[0].messages.length, { timeout: 30000 }).toBe(6);
      expect(requests().at(-1).messages[0].content).toBe('Tu es un mentor informatique. Réponds en français, de manière claire et concise. Aide-moi à comprendre, construire et déboguer mes projets.');
      await invoke('local_stop');
    });
  } else {
    await step('data, image and window state survived the restart', async () => {
      expect(workspace().notes[0].title).toBe('Note avec image (v2)');
      await nav('Navigation principale', 'Notes');
      const image = page.getByRole('textbox', { name: 'Contenu de la note' }).locator('img[data-media]');
      await expect.poll(() => image.evaluate(img => img.complete && img.naturalWidth)).toBe(900);
      const state = fs.readdirSync(dataDir).filter(name => name.includes('window-state'));
      expect(state.length).toBe(1);
      return state[0];
    });
    await step('killing EpiDesk also ends the engine it started', async () => {
      await nav('Outils', 'Agents');
      await send(page, 'Message avant arrêt forcé');
      await expect(page.locator('.agent-message.is-writing')).toBeVisible({ timeout: 20000 });
      expect(engines()).toBe('1');
      execSync('powershell -NoProfile -Command "Get-Process epidesk -ErrorAction SilentlyContinue | Where-Object { $_.Path -like \'*src-tauri*target*debug*\' } | Stop-Process -Force"');
      await expect.poll(() => engines(), { timeout: 10000 }).toBe('0');
    });
  }
  results.push(errors.length ? `FAIL  console errors: ${errors.slice(0, 5).join(' | ')}` : 'ok    no console error');
} finally {
  console.log(results.join('\n'));
  await browser.close().catch(() => {});
}
process.exit(results.some(line => line.startsWith('FAIL')) ? 1 : 0);
