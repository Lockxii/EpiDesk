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

  // Sends one request in a new discussion (or the current one), agrees to whatever the app asks (file changes, deletions,
  // addresses, commands), and reports what happened. `level` is the reasoning level picked under the composer.
  const ask = async (name, text, { fresh = true, expectTools = [], level = 'Sans réflexion' } = {}) => {
    if (only.length && !only.includes(name)) return;
    // A tool may have shown another page: come back to the chat.
    if (!await page.locator('.agent-chat-head').isVisible()) { await page.getByRole('navigation', { name: 'Outils' }).getByRole('button', { name: 'Agents', exact: true }).click(); await expect(page.locator('.agent-chat-head')).toBeVisible(); }
    if (fresh) await page.getByRole('button', { name: 'Nouvelle discussion', exact: true }).click();
    const picker = page.getByRole('group', { name: 'Options du message' }).getByRole('slider', { name: 'Niveau de réflexion' });
    if (await picker.getAttribute('aria-valuetext') !== level) { await picker.fill(String(['Sans réflexion', 'Réflexion rapide', 'Réflexion normale', 'Réflexion poussée', 'Réflexion max'].indexOf(level))); await expect(picker).toHaveAttribute('aria-valuetext', level); }
    const count = () => { const data = workspace(); return (data.conversations ?? []).reduce((sum, item) => sum + item.messages.length, 0); };
    const before = count();
    await page.getByLabel('Message à l’agent').fill(text);
    const sent = Date.now();
    await page.getByLabel('Message à l’agent').press('Enter');
    let allowed = 0;
    const statuses = [], asked = [];
    // The answer is over once it is saved (the chat itself may no longer be on screen).
    while (count() < before + 2) {
      const state = await page.evaluate(() => ({ confirm: document.querySelector('.agent-confirm strong')?.textContent || '', detail: document.querySelector('.agent-confirm code')?.textContent || '', status: document.querySelector('.agent-thinking')?.textContent?.trim() || '', failure: document.querySelector('.agent-transcript .agent-error')?.textContent || '' }));
      if (state.status && statuses.at(-1) !== state.status) statuses.push(state.status);
      if (state.failure) throw new Error(`erreur affichée : ${state.failure}`);
      if (state.confirm) { allowed++; asked.push(`${state.confirm} : ${state.detail}`); await page.locator('.agent-confirm').getByRole('button', { name: 'Autoriser', exact: true }).click(); }
      if (Date.now() - sent > 6 * 60_000) throw new Error('pas de fin de réponse après 6 minutes');
      await page.waitForTimeout(150);
    }
    const seconds = (Date.now() - sent) / 1000;
    const message = [...workspace().conversations].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0].messages.at(-1), steps = message.steps ?? [];
    log(`\n■ ${name} — « ${text} »  (${seconds.toFixed(1)} s${level === 'Sans réflexion' ? '' : `, ${level.toLowerCase()}`}${allowed ? `, ${allowed} accord(s) donné(s) : ${asked.join(' | ')}` : ''})`);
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
  await ask('flou', 'crée un ticket');
  // Internet: a search, the encyclopedia, a page whose address the user gave.
  await ask('web', 'cherche sur internet quelle est la dernière version stable de Rust', { expectTools: ['web_search'] });
  await ask('web2', 'cherche sur le web comment fonctionne la commande dup2 en C et explique-moi en bref', { expectTools: ['web_search'] });
  await ask('wikipédia', 'c’est quoi un sémaphore en informatique ? regarde sur Wikipédia', { expectTools: ['wikipedia'] });
  await ask('page', 'lis la page https://doc.rust-lang.org/book/ch04-01-what-is-ownership.html et résume-la en trois points', { expectTools: ['read_page'] });
  // Everyday helpers.
  await ask('calcul', 'combien font 17,5 % de 2480 ?', { expectTools: ['calculate'] });
  await ask('heure', 'quelle heure est-il ?', { expectTools: ['get_time'] });
  await ask('lister', 'quels tickets sont terminés ?', { expectTools: ['list_tickets'] });
  await ask('module', 'j’ai eu 3,5 au module B-CPE-110, il vaut 5 crédits', { expectTools: ['save_module'] });
  await ask('supprimer', 'supprime le ticket « Gérer les pipes »', { expectTools: ['delete_item'] });
  await ask('compléter', 'ajoute la ligne « // TODO : gérer les signaux » à la fin de main.c du Mini shell', { expectTools: [] });
  await ask('renommer', 'renomme le fichier lexer.h du Mini shell en lexer.hpp', { expectTools: ['move_file'] });
  await ask('thème', 'passe l’app en thème clair', { expectTools: ['change_settings'] });
  await ask('thème2', 'remets le thème sombre', { expectTools: ['change_settings'] });
  await ask('focus', 'lance un focus de 20 minutes sur le Mini shell', { expectTools: ['start_focus'] });
  await ask('ouvrir', 'ouvre la page de l’agenda', { expectTools: ['open_page'] });
  // The same question at three reasoning levels: the time and the size of the reasoning show what each one costs.
  await ask('réflexion0', 'par quel ticket du Mini shell je devrais commencer, et pourquoi ?');
  await ask('réflexion1', 'par quel ticket du Mini shell je devrais commencer, et pourquoi ?', { level: 'Réflexion rapide' });
  await ask('réflexion2', 'par quel ticket du Mini shell je devrais commencer, et pourquoi ?', { level: 'Réflexion normale' });
  await ask('réflexion3', 'par quel ticket du Mini shell je devrais commencer, et pourquoi ?', { level: 'Réflexion poussée' });
  await ask('réflexion+outil', 'ajoute un ticket pour relire le parser, priorité basse', { level: 'Réflexion rapide', expectTools: ['create_ticket'] });

  const data = workspace();
  log(`\nÉtat final : projets ${data.projects.map(item => item.name).join(', ')} · tickets ${data.tickets.map(item => `${item.title} [${item.status}]`).join(', ')}`);
  log(`  événements ${data.events.map(item => `${item.title} ${item.date} ${item.time} ${item.duration} min`).join(', ') || 'aucun'} · notes ${data.notes.map(item => item.title).join(', ')} · liens ajoutés ${data.resources.filter(item => /cppreference/.test(item.url)).map(item => item.name).join(', ') || 'aucun'}`);
  log(`  main.c : ${fs.readFileSync(source, 'utf8').replace(/\s+/g, ' ')}`);
  log(`  modules ${data.academics.modules.map(item => `${item.title} ${item.grade}/4 ${item.credits} ECTS`).join(', ') || 'aucun'} · thème ${data.settings.theme} · minuteur ${await page.evaluate(() => localStorage.getItem('epidesk-focus'))}`);
  // How much of the model's 16 384 tokens the longest request used.
  try { const sizes = [...fs.readFileSync(path.join(dataDir, 'local-ai.log'), 'utf8').matchAll(/n_tokens = (\d+)/g)].map(found => Number(found[1])); log(`  plus longue requête : ${Math.max(0, ...sizes)} tokens sur 16384 (${sizes.length} requêtes)`); } catch { /* pas de journal */ }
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
