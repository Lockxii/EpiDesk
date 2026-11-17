// What the real Bonsai model does with the tools, on the isolated test build (identifier fr.epidesk.dev, started with
// the debugging port: see scripts/native-check.mjs). The model file and llama-server must already be reachable from
// that data folder. Nothing is asserted about the wording: the script prints, for each request, the actions taken,
// the answer and the time, and fails only when an expected action did not happen.
//   node scripts/real-tools-check.mjs
import { chromium, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const dataDir = path.join(process.env.APPDATA, 'fr.epidesk.dev');
const workspace = () => { try { return JSON.parse(fs.readFileSync(path.join(dataDir, 'workspace.json'), 'utf8')); } catch { return {}; } };
const log = line => console.log(line);
const folder = path.join(process.cwd(), 'test-results', 'native', 'minishell'), source = path.join(folder, 'main.c');
const only = process.argv.slice(2).flatMap(value => value.split(',')).filter(Boolean);

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.EPIDESK_CDP_PORT || '9333'}`);
const page = browser.contexts()[0].pages().find(candidate => candidate.url().includes('tauri.localhost')) ?? browser.contexts()[0].pages()[0];
const invoke = (command, args = {}) => page.evaluate(([name, payload]) => window.__TAURI_INTERNALS__.invoke(name, payload), [command, args]);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const missed = [];
try {
  await expect(page.getByRole('navigation', { name: 'Outils' })).toBeVisible({ timeout: 20000 });
  expect(await invoke('media_folder')).toContain('fr.epidesk.dev');
  const status = await invoke('local_status');
  log(`moteur : ${status.server} · ${status.version}`);
  const artifacts = await invoke('agent_artifacts_dir');
  expect(artifacts).toMatch(/EpiDesk \(dev\)$/);

  await page.getByRole('navigation', { name: 'Outils' }).getByRole('button', { name: 'Agents', exact: true }).click();
  if (!workspace().agents?.length) {
    fs.rmSync(folder, { recursive: true, force: true }); fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(source, '#include <stdio.h>\n\nint main(void)\n{\n    printf("minishell$ ");\n    return 0;\n}\n');
    await page.locator('.agent-provider-card').filter({ hasText: 'Local' }).click();
    const dialog = page.getByRole('dialog', { name: 'Nouvel agent' });
    await expect(dialog.getByRole('radio', { name: /Bonsai 2 · 9B/ })).toHaveAttribute('aria-checked', 'true');
    await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
    await expect.poll(() => workspace().agents?.length ?? 0).toBe(1);
    // A small, realistic workspace.
    const data = workspace(), at = new Date().toISOString(), ticket = (title, extra = {}) => ({ id: `t-${title.length}-${Math.round(Math.random() * 1e9)}`, title, description: '', projectId: 'project-shell', status: 'todo', priority: 'medium', due: '', createdAt: at, color: '', labels: [], order: 0, checklist: [], comments: [], attachments: [], ...extra });
    data.profile.name = 'Korian';
    data.projects.push({ id: 'project-shell', name: 'Mini shell', description: 'Un shell en C pour Epitech', color: '#013AFB', icon: 'terminal', iconMode: 'auto', status: 'active', due: '2026-12-05', tags: ['C'], repo: '', folder, createdAt: at });
    data.tickets.push(ticket('Écrire le parser', { priority: 'high', due: '2026-11-18' }), ticket('Gérer les pipes'), ticket('Corriger la fuite mémoire', { status: 'doing' }));
    data.notes.push({ id: 'note-git', title: 'Commandes Git', body: '<p>git status, git add -p, git commit --amend</p>', format: 'html', pinned: false, updatedAt: at, tags: ['outils'] });
    await invoke('save_workspace', { data: JSON.stringify(data) });
    await page.reload();
    await expect(page.getByRole('navigation', { name: 'Outils' })).toBeVisible({ timeout: 20000 });
    await page.getByRole('navigation', { name: 'Outils' }).getByRole('button', { name: 'Agents', exact: true }).click();
  }
  await expect(page.locator('.agent-chat-head')).toContainText('Bonsai');

  // Sends one request in a new discussion (or the current one), allows file changes when asked, and reports what happened.
  const ask = async (name, text, { fresh = true, expectTools = [], thinking = false } = {}) => {
    if (only.length && !only.includes(name)) return;
    if (fresh) await page.getByRole('button', { name: 'Nouvelle discussion', exact: true }).click();
    const toggle = page.getByRole('group', { name: 'Options de l’agent' }).getByRole('button', { name: 'Réflexion' });
    if ((await toggle.getAttribute('aria-pressed') === 'true') !== thinking) await toggle.click();
    const count = () => { const data = workspace(); return (data.conversations ?? []).reduce((sum, item) => sum + item.messages.length, 0); };
    const before = count();
    await page.getByLabel('Message à l’agent').fill(text);
    const sent = Date.now();
    await page.getByLabel('Message à l’agent').press('Enter');
    let allowed = 0;
    const statuses = [];
    for (;;) {
      const state = await page.evaluate(() => ({ busy: !!document.querySelector('.agent-send.is-stop'), confirm: !!document.querySelector('.agent-confirm'), status: document.querySelector('.agent-thinking')?.textContent?.trim() || '', failure: document.querySelector('.agent-transcript .agent-error')?.textContent || '' }));
      if (state.status && statuses.at(-1) !== state.status) statuses.push(state.status);
      if (state.failure) throw new Error(`erreur affichée : ${state.failure}`);
      if (state.confirm) { allowed++; await page.locator('.agent-confirm').getByRole('button', { name: 'Autoriser', exact: true }).click(); }
      if (!state.busy && Date.now() - sent > 800) break;
      if (Date.now() - sent > 5 * 60_000) throw new Error('pas de fin de réponse après 5 minutes');
      await page.waitForTimeout(150);
    }
    const seconds = (Date.now() - sent) / 1000;
    await expect.poll(count, { timeout: 10000 }).toBeGreaterThanOrEqual(before + 2);
    const message = [...workspace().conversations].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0].messages.at(-1), steps = message.steps ?? [];
    log(`\n■ ${name} — « ${text} »  (${seconds.toFixed(1)} s${thinking ? ', réflexion activée' : ''}${allowed ? `, ${allowed} écriture(s) autorisée(s)` : ''})`);
    for (const item of steps) log(`    ${item.ok ? '✓' : '✗'} [${item.tool}] ${item.label}`);
    log(`    états affichés : ${statuses.length > 8 ? [...statuses.slice(0, 4), `… (${statuses.length - 7} autres)`, ...statuses.slice(-3)].join(' → ') : statuses.join(' → ')}`);
    if (message.thinking) log(`    raisonnement : ${message.thinking.length} caractères — ${message.thinking.replace(/\s+/g, ' ').slice(0, 160)}…`);
    log(`    réponse : ${message.content.replace(/\s+/g, ' ').slice(0, 420)}`);
    const used = steps.filter(item => item.ok).map(item => item.tool), lacking = expectTools.filter(tool => !used.includes(tool));
    if (lacking.length) { missed.push(`${name} : ${lacking.join(', ')} non appelé`); log(`    !! attendu : ${lacking.join(', ')}`); }
    if (!expectTools.length && steps.length) log('    (aucun outil n’était attendu)');
    return message;
  };

  await ask('salut', 'salut, ça va ?');
  await ask('lecture', 'j’ai quoi d’urgent en ce moment ?');
  await ask('projet', 'crée un projet Portfolio en React avec un ticket pour faire la maquette', { expectTools: ['create_project', 'create_ticket'] });
  await ask('projet2', 'crée un projet nommé Site vitrine avec deux tickets : maquette et intégration', { expectTools: ['create_project', 'create_ticket'] });
  await ask('ticket', 'ajoute un ticket pour corriger le bug du prompt dans le Mini shell', { expectTools: ['create_ticket'] });
  await ask('ticket2', 'nouveau ticket : écrire les tests du parser, priorité haute, pour vendredi', { expectTools: ['create_ticket'] });
  await ask('noter', 'note que le rendu du Mini shell est le 5 décembre', { expectTools: [] });
  await ask('terminer', 'passe le ticket du parser en terminé', { expectTools: ['update_ticket'] });
  await ask('agenda', 'ajoute une révision d’algo demain à 18h pendant 1h30', { expectTools: ['create_event'] });
  await ask('agenda2', 'mets-moi un point projet lundi prochain à 14h', { expectTools: ['create_event'] });
  await ask('agenda3', 'ajoute un TD de maths vendredi à 10h', { expectTools: ['create_event'] });
  await ask('échéance', 'mets l’échéance du ticket des pipes au 5 décembre', { expectTools: ['update_ticket'] });
  await ask('déplacer', 'finalement décale la révision d’algo à 20h', { fresh: false, expectTools: ['update_event'] });
  await ask('note', 'crée une note « Pointeurs en C » avec un résumé court et un exemple de code', { expectTools: ['create_note'] });
  await ask('artefact', 'fais-moi une fiche de révision sur les pipes Unix et enregistre-la dans un fichier', { expectTools: ['create_artifact'] });
  await ask('script', 'écris-moi un script Python qui renomme tous les fichiers .txt d’un dossier en ajoutant la date, et enregistre-le', { expectTools: ['create_artifact'] });
  await ask('fichier', 'crée un fichier lexer.h dans le projet Mini shell avec le prototype d’une fonction lex', { expectTools: ['write_file'] });
  await ask('lire', 'lis le fichier main.c du projet Mini shell et dis-moi ce qu’il fait', { expectTools: ['read_file'] });
  await ask('modifier', 'modifie-le pour qu’il renvoie 1 au lieu de 0', { fresh: false, expectTools: ['edit_file'] });
  await ask('chercher', 'retrouve dans mes fichiers celui qui contient printf', { expectTools: ['find_files'] });
  await ask('lien', 'enregistre le lien https://en.cppreference.com/w/c sous le nom « Référence C »', { expectTools: ['add_link'] });
  await ask('réflexion', 'par quel ticket du Mini shell je devrais commencer, et pourquoi ?', { thinking: true });
  await ask('flou', 'crée un ticket');

  const data = workspace();
  log(`\nÉtat final : projets ${data.projects.map(item => item.name).join(', ')} · tickets ${data.tickets.map(item => `${item.title} [${item.status}]`).join(', ')}`);
  log(`  événements ${data.events.map(item => `${item.title} ${item.date} ${item.time} ${item.duration} min`).join(', ') || 'aucun'} · notes ${data.notes.map(item => item.title).join(', ')} · liens ajoutés ${data.resources.filter(item => /cppreference/.test(item.url)).map(item => item.name).join(', ') || 'aucun'}`);
  log(`  main.c : ${fs.readFileSync(source, 'utf8').replace(/\s+/g, ' ')}`);
  // What was really written to disk: the beginning and the end of each file.
  for (const name of [...fs.readdirSync(artifacts).map(file => path.join(artifacts, file)), ...fs.readdirSync(folder).filter(file => file !== 'main.c').map(file => path.join(folder, file))]) {
    const content = fs.readFileSync(name, 'utf8'), flat = content.split('\n').join('⏎');
    log(`  fichier ${path.basename(name)} (${content.length} car.) : ${flat.slice(0, 150)} … ${flat.slice(-70)}`);
  }
  fs.mkdirSync(path.join(process.cwd(), 'test-results', 'native'), { recursive: true });
  await page.screenshot({ path: path.join(process.cwd(), 'test-results', 'native', 'real-tools.png') });
  await invoke('local_stop');
  log(errors.length ? `erreurs de page : ${errors.join(' | ')}` : 'aucune erreur de page');
  log(missed.length ? `ACTIONS MANQUÉES : ${missed.join(' ; ')}` : 'toutes les actions attendues ont eu lieu');
} catch (error) {
  missed.push('échec');
  log(`ÉCHEC : ${String(error.message || error).split('\n')[0]}`);
  try { log(`journal du moteur (fin) : ${fs.readFileSync(path.join(dataDir, 'local-ai.log'), 'utf8').split('\n').filter(Boolean).slice(-8).join(' ⏎ ').slice(0, 1200)}`); } catch { /* pas de journal */ }
  await invoke('local_stop').catch(() => {});
} finally { await browser.close().catch(() => {}); }
process.exit(missed.length ? 1 : 0);
