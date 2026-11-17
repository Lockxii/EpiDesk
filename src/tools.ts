// Tools an agent can call: act in the workspace (projects, tickets, notes, agenda) and work with files inside the
// folders it is allowed to reach. Each tool returns a short text for the model and a step shown under the answer.
// Agents never delete anything and never run programs.
import { agentEdit, agentFind, agentList, agentRead, agentWrite } from './bridge';
import type { ToolCall } from './bridge';
import { markdownToHtml } from './markdown';
import { eventSchema, localDate, noteSchema, now, projectSchema, resourceSchema, ticketDone, ticketSchema, uid } from './model';
import type { Agent, Step, Workspace } from './model';

/** Tools need the OpenAI-style protocol: not available for Claude's API nor for account connections. On by default for the local model. */
export const supportsTools = (agent: Pick<Agent, 'provider' | 'connection'>) => agent.connection !== 'account' && agent.provider !== 'anthropic';
export const usesTools = (agent: Pick<Agent, 'provider' | 'connection' | 'tools'>) => supportsTools(agent) && (agent.tools ?? agent.provider === 'local');

export type Root = { alias: string; path: string };
export const ARTIFACTS = 'Artefacts';
const fold = (value: string) => value.toLocaleLowerCase('fr').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
const baseName = (path: string) => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path;
/** Folders the agent may reach, each under a short name it uses in paths: its artifacts, the project folders, its extra folders. */
export function fileRoots(data: Workspace, agent: Pick<Agent, 'folders'>, artifacts: string): Root[] {
  const roots: Root[] = artifacts ? [{ alias: ARTIFACTS, path: artifacts }] : [], taken = new Set(roots.map(root => fold(root.alias)));
  const add = (alias: string, path: string) => { const name = alias.replace(/[\\/]/g, ' ').trim(); if (!path.trim() || !name || taken.has(fold(name)) || roots.some(root => fold(root.path) === fold(path))) return; taken.add(fold(name)); roots.push({ alias: name, path }); };
  for (const project of data.projects) add(project.name, project.folder);
  for (const folder of agent.folders) add(baseName(folder), folder);
  return roots;
}

export function toolsPrompt(roots: Root[]): string {
  const lines = [
    '--- Outils ---',
    'Tu peux agir dans EpiDesk avec les outils fournis : créer et modifier des projets, des tickets, des notes et des événements, enregistrer des liens, chercher dans tout l’espace.',
    '- Quand on te demande de créer, modifier, terminer, noter ou planifier quelque chose, appelle l’outil tout de suite avec ce que tu sais, sans demander de confirmation ni de détails : déduis un titre court de la demande et laisse de côté les champs facultatifs (priorité, échéance, description).',
    '- Dès que la demande décrit la chose, agis. Exemples : « ajoute un ticket pour corriger le bug du prompt » → create_ticket avec le titre « Corriger le bug du prompt » ; « note que le rendu est vendredi » → create_note.',
    '- Pose une question seulement si la demande ne contient aucun sujet (« crée un ticket », sans rien d’autre) : demande alors uniquement ce qui manque, en une phrase.',
    '- N’écris jamais qu’une action est faite sans avoir appelé l’outil dans ce même tour : seul l’outil agit.',
    '- Désigne les projets, tickets et notes par leur nom exact. Heures au format HH:MM.',
    // Small models miscount days ("vendredi", "lundi prochain" became wrong dates): the app works the date out from the user's words.
    '- Dates : ne calcule jamais une date toi-même. Recopie les mots de la demande (« demain », « vendredi », « lundi prochain », « 5 décembre ») ou donne AAAA-MM-JJ : EpiDesk calcule le jour.',
    '- Les projets, tickets ouverts, événements et notes sont déjà listés plus haut : réponds aux questions à partir de cette liste, sans outil. search_workspace sert seulement à retrouver ce qui n’y figure pas (ticket terminé, ancienne note, lien).',
    '- Tu ne peux rien supprimer ni lancer de programme.',
  ];
  if (roots.length) lines.push(
    `- Fichiers : tu peux lister, chercher, lire, créer et modifier des fichiers texte dans ces dossiers : ${roots.map(root => root.alias).join(' ; ')}. Écris les chemins en commençant par le nom du dossier, par exemple « ${roots[roots.length - 1].alias}/fichier.txt ». Lis un fichier avant de le modifier. Pour créer un fichier ou en remplacer tout le contenu, appelle write_file avec seulement son chemin : tu écriras le contenu juste après, quand l’outil te le demandera.`,
    `- Pour un document à garder (plan, fiche de révision, script, code complet), appelle create_artifact avec seulement le nom du fichier : tu écriras le contenu juste après, quand l’outil te le demandera. Il est enregistré dans le dossier ${ARTIFACTS}. Reste concis (500 mots environ) sauf si on te demande plus long.`,
  );
  lines.push('- Après tes actions, dis en une ou deux phrases ce que tu as fait.');
  return lines.join('\n');
}

const text = { type: 'string' } as const, texts = { type: 'array', items: text } as const;
const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[]) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } });
export function toolDefinitions(data: Workspace, files: boolean) {
  const statuses = data.board.columns.map(column => column.name), priorities = data.board.priorities.map(priority => priority.name);
  const date = { type: 'string', description: 'Les mots de la demande (demain, vendredi, lundi prochain, 5 décembre) ou AAAA-MM-JJ' }, projectStates = ['à explorer', 'en cours', 'terminé'];
  const list = [
    tool('create_project', 'Crée un projet.', { name: text, description: text, tags: { ...texts, description: 'Technologies' }, due: date, status: { type: 'string', enum: projectStates } }, ['name']),
    tool('update_project', 'Modifie un projet existant.', { project: { type: 'string', description: 'Nom actuel du projet' }, name: text, description: text, due: date, status: { type: 'string', enum: projectStates } }, ['project']),
    tool('create_ticket', 'Crée un ticket.', { title: text, project: { type: 'string', description: 'Nom du projet' }, status: { type: 'string', enum: statuses }, priority: { type: 'string', enum: priorities }, due: date, description: text, checklist: { ...texts, description: 'Sous-tâches' } }, ['title']),
    tool('update_ticket', 'Modifie un ticket existant : statut (par exemple pour le terminer), priorité, échéance, sous-tâches, commentaire.', { ticket: { type: 'string', description: 'Titre actuel du ticket' }, title: text, status: { type: 'string', enum: statuses }, priority: { type: 'string', enum: priorities }, due: date, project: text, description: text, add_checklist: texts, comment: text }, ['ticket']),
    tool('create_note', 'Crée une note. Contenu en Markdown.', { title: text, content: text, tags: texts }, ['title', 'content']),
    tool('read_note', 'Lit le texte complet d’une note.', { title: text }, ['title']),
    tool('update_note', 'Ajoute du texte à la fin d’une note, ou remplace tout son contenu. Contenu en Markdown.', { title: text, content: text, mode: { type: 'string', enum: ['ajouter', 'remplacer'] } }, ['title', 'content']),
    tool('create_event', 'Ajoute un événement à l’agenda.', { title: text, date, time: { type: 'string', description: 'HH:MM' }, duration: { type: 'integer', description: 'Durée en minutes' }, location: text }, ['title', 'date', 'time']),
    tool('update_event', 'Déplace ou modifie un événement de l’agenda.', { event: { type: 'string', description: 'Titre actuel de l’événement' }, on: { type: 'string', description: 'Sa date actuelle si plusieurs portent ce titre' }, title: text, date, time: { type: 'string', description: 'HH:MM' }, duration: { type: 'integer' }, location: text }, ['event']),
    tool('add_link', 'Enregistre un lien dans la page Liens.', { name: text, url: text, note: text }, ['name', 'url']),
    tool('search_workspace', 'Cherche un mot dans tout l’espace, pour retrouver ce qui n’est pas dans le résumé : tickets terminés, anciennes notes, liens, événements lointains.', { query: text }, ['query']),
  ];
  if (files) list.push(
    tool('list_files', 'Liste le contenu d’un dossier accessible. Sans chemin : liste les dossiers accessibles.', { path: text }, []),
    tool('find_files', 'Cherche des fichiers par leur nom, puis dans leur contenu si aucun nom ne correspond. in_content force la recherche dans le contenu.', { query: text, in_content: { type: 'boolean' } }, ['query']),
    tool('read_file', 'Lit un fichier texte.', { path: text, start_line: { type: 'integer' } }, ['path']),
    tool('write_file', 'Crée un fichier texte ou remplace tout son contenu. Donne seulement son chemin : tu écriras son contenu juste après, dans ta réponse.', { path: text }, ['path']),
    tool('edit_file', 'Remplace un passage exact d’un fichier par un autre. Le passage doit apparaître une seule fois.', { path: text, find: text, replace: text }, ['path', 'find', 'replace']),
    tool('create_artifact', `Crée un fichier dans le dossier ${ARTIFACTS} (document, fiche, script, code). Donne seulement son nom : tu écriras son contenu juste après, dans ta réponse.`, { name: { type: 'string', description: 'Nom du fichier avec extension, par exemple plan.md' } }, ['name']),
  );
  return list;
}

export type FileApi = { list: typeof agentList; find: typeof agentFind; read: typeof agentRead; write: typeof agentWrite; edit: typeof agentEdit };
export type ToolContext = {
  current: () => Workspace;
  update: (change: (prev: Workspace) => Workspace) => void;
  agent: Pick<Agent, 'name' | 'autoWrite'>;
  roots: Root[];
  /** Asks the user before a file outside the artifacts folder is changed. */
  confirm: (question: { title: string; detail: string; preview: string }) => Promise<boolean>;
  /** Note HTML goes through the same sanitizer as anything typed or pasted in a note. */
  sanitize: (html: string) => string;
  files?: FileApi;
  /** The current time (tests set it). */
  now?: () => Date;
};
/** A file announced by a tool call, whose content is the model's next answer. Written inside a tool call, a long document
 *  often never ends: the model cannot close it and keeps adding closing remarks. As a plain answer it streams and stops by itself. */
export type AwaitedFile = { tool: string; root: Root; relative: string; shown: string; args: string };
type Done = { result: string; label: string; root?: string; path?: string; awaiting?: AwaitedFile };
const askContent = (shown: string) => `Écris maintenant le contenu complet du fichier « ${shown} » dans ta réponse, et rien d’autre : ta réponse sera enregistrée telle quelle dans ce fichier.`;
class ToolError extends Error {}
const fail = (message: string): never => { throw new ToolError(message); };

const asText = (value: unknown, max = 5000) => typeof value === 'string' ? value.trim().slice(0, max) : typeof value === 'number' ? String(value) : '';
const asList = (value: unknown, max: number, size: number) => (Array.isArray(value) ? value : typeof value === 'string' && value.trim() ? value.split(',') : []).map(item => asText(item, size)).filter(Boolean).slice(0, max);
const WEEKDAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'], MONTHS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];
/** A date given as AAAA-MM-JJ or in the user's own words ("demain", "lundi prochain", "5 décembre"). A weekday is its next occurrence after today. */
export function parseDate(value: string, today: Date): string | null {
  const text = fold(value).replace(/^(le|ce|pour|avant) /, '');
  const at = (offset: number) => localDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset, 12));
  const exact = (year: number, month: number, day: number) => { const date = new Date(year, month - 1, day, 12); return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? localDate(date) : null; };
  /** Without a year, a day already past means next year's. */
  const coming = (year: string | undefined, month: number, day: number) => { const date = exact(year ? Number(year) : today.getFullYear(), month, day); return date && !year && date < at(0) ? exact(today.getFullYear() + 1, month, day) : date; };
  let found: RegExpExecArray | null;
  if ((found = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text))) return exact(Number(found[1]), Number(found[2]), Number(found[3]));
  if (/^aujourd.?hui$/.test(text)) return at(0);
  if (text === 'demain') return at(1);
  if (/^apres[- ]demain$/.test(text)) return at(2);
  if ((found = /^dans (\d{1,3}) (jours?|semaines?)$/.exec(text))) return at(Number(found[1]) * (found[2].startsWith('semaine') ? 7 : 1));
  if ((found = /^(dimanche|lundi|mardi|mercredi|jeudi|vendredi|samedi)( prochain| qui vient)?( en huit)?$/.exec(text))) return at(((WEEKDAYS.indexOf(found[1]) - today.getDay() + 7) % 7 || 7) + (found[3] ? 7 : 0));
  if ((found = /^(?:(?:dimanche|lundi|mardi|mercredi|jeudi|vendredi|samedi) )?(\d{1,2})(?:er)? (janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: (\d{4}))?$/.exec(text))) return coming(found[3], MONTHS.indexOf(found[2]) + 1, Number(found[1]));
  if ((found = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/.exec(text))) return coming(found[3], Number(found[2]), Number(found[1]));
  return null;
}
const asDate = (value: unknown, name: string, today: Date) => { const date = asText(value, 40); if (!date) return ''; return parseDate(date, today) ?? fail(`La ${name} « ${date} » n’est pas comprise : donne AAAA-MM-JJ, ou un mot comme « demain », « vendredi », « lundi prochain », « 5 décembre ».`); };
/** "18h", "9:30" or "18h05" become "18:00", "09:30", "18:05"; an empty value stays empty. */
const asTime = (value: unknown) => { const raw = asText(value, 10).toLowerCase().replace(/\s/g, ''); if (!raw) return ''; const match = /^(\d{1,2})[:h](\d{2})$/.exec(raw) ?? /^(\d{1,2})h?$/.exec(raw); return match && Number(match[1]) < 24 && Number(match[2] ?? 0) < 60 ? `${match[1].padStart(2, '0')}:${match[2] ?? '00'}` : fail('L’heure doit être au format HH:MM.'); };
const longDay = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const names = (items: string[]) => items.length ? items.slice(0, 12).map(item => `« ${item} »`).join(', ') : 'aucun';
/** The item whose name matches: exactly first, then the only one containing the words. */
function pick<T>(items: T[], wanted: string, name: (item: T) => string, kind: string): T {
  const key = fold(wanted);
  if (!key) return fail(`Indique le nom du ${kind}.`);
  const exact = items.filter(item => fold(name(item)) === key);
  if (exact.length) return exact[0];
  const close = items.filter(item => fold(name(item)).includes(key) || key.includes(fold(name(item))));
  if (close.length === 1) return close[0];
  return fail(close.length ? `Plusieurs ${kind}s correspondent à « ${wanted} » : ${names(close.map(name))}. Précise lequel.` : `Aucun ${kind} nommé « ${wanted} ». Existants : ${names(items.map(name))}.`);
}
const projectState = (value: unknown) => { const key = fold(asText(value, 30)); return !key ? undefined : /termin|fini|done|livr/.test(key) ? 'done' as const : /cours|actif|active/.test(key) ? 'active' as const : /explor|idee|idea/.test(key) ? 'idea' as const : fail('Statut de projet inconnu : utilise « à explorer », « en cours » ou « terminé ».'); };
function column(data: Workspace, value: unknown) {
  const key = fold(asText(value, 40)); if (!key) return undefined;
  return data.board.columns.find(item => fold(item.name) === key || fold(item.id) === key) ?? (/termin|fini|done|fait$/.test(key) ? data.board.columns.find(item => item.done) : undefined) ?? fail(`Statut inconnu « ${asText(value, 40)} ». Statuts : ${names(data.board.columns.map(item => item.name))}.`);
}
function priority(data: Workspace, value: unknown) {
  const key = fold(asText(value, 40)); if (!key) return undefined;
  const synonyms: Record<string, string> = { haute: 'high', high: 'high', urgent: 'high', urgente: 'high', normale: 'medium', normal: 'medium', moyenne: 'medium', medium: 'medium', basse: 'low', low: 'low', faible: 'low' };
  return data.board.priorities.find(item => fold(item.name) === key || fold(item.id) === key) ?? data.board.priorities.find(item => item.id === synonyms[key]) ?? fail(`Priorité inconnue « ${asText(value, 40)} ». Priorités : ${names(data.board.priorities.map(item => item.name))}.`);
}
const plainNote = (body: string, format: string) => format === 'html' ? body.replace(/<img\b[^>]*>/gi, ' ').replace(/<\/(p|div|li|h1|h2|h3|blockquote|pre)>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/\n{3,}/g, '\n\n').trim() : body;

/** Where a path given by the model points: "Folder name/inside/file", or an absolute path inside an allowed folder. */
export function locate(path: string, roots: Root[]): { root: Root; relative: string } {
  const cleaned = path.trim().replace(/\\/g, '/');
  if (!roots.length) return fail('Aucun dossier n’est accessible.');
  for (const root of roots) { const base = root.path.replace(/\\/g, '/').replace(/\/+$/, ''); if (fold(cleaned) === fold(base) || fold(cleaned).startsWith(`${fold(base)}/`)) return { root, relative: cleaned.slice(base.length).replace(/^\/+/, '') }; }
  const [first, ...rest] = cleaned.replace(/^\/+/, '').split('/');
  const root = roots.find(item => fold(item.alias) === fold(first));
  if (root) return { root, relative: rest.join('/') };
  return fail(`Dossier inconnu « ${first} ». Dossiers accessibles : ${roots.map(item => item.alias).join(', ')}. Écris le chemin comme « ${roots[0].alias}/fichier.txt ».`);
}

async function execute(name: string, args: Record<string, unknown>, context: ToolContext): Promise<Done> {
  const data = context.current(), files = context.files ?? { list: agentList, find: agentFind, read: agentRead, write: agentWrite, edit: agentEdit };
  const clock = context.now?.() ?? new Date(), day = (value: unknown, name = 'date') => asDate(value, name, clock);
  const change = (next: (prev: Workspace) => Workspace) => context.update(next);
  const shown = (root: Root, relative: string) => relative ? `${root.alias}/${relative}` : root.alias;
  const mayWrite = async (root: Root, relative: string, preview: string) => { if (root.alias === ARTIFACTS || context.agent.autoWrite) return; if (!await context.confirm({ title: `${context.agent.name} veut écrire un fichier`, detail: shown(root, relative), preview: preview.slice(0, 1500) })) fail('Refusé par l’utilisateur : le fichier n’a pas été modifié.'); };
  switch (name) {
    case 'create_project': {
      const title = asText(args.name, 100) || fail('Indique le nom du projet.');
      if (data.projects.some(project => fold(project.name) === fold(title))) fail(`Un projet « ${title} » existe déjà.`);
      if (data.projects.length >= 3000) fail('Limite de projets atteinte.');
      const project = projectSchema.parse({ id: uid(), name: title, description: asText(args.description, 3000), color: data.board.colors[data.projects.length % data.board.colors.length], icon: 'code', iconMode: 'auto', status: projectState(args.status) ?? 'active', due: day(args.due, 'date d’échéance'), tags: asList(args.tags, 12, 30), repo: '', folder: '', createdAt: now() });
      change(prev => ({ ...prev, projects: [...prev.projects, project] }));
      return { result: `Projet « ${project.name} » créé.`, label: `Projet créé : ${project.name}` };
    }
    case 'update_project': {
      const project = pick(data.projects, asText(args.project, 100), item => item.name, 'projet'), status = projectState(args.status);
      const renamed = asText(args.name, 100);
      if (renamed && data.projects.some(item => item.id !== project.id && fold(item.name) === fold(renamed))) fail(`Un projet « ${renamed} » existe déjà.`);
      const next = projectSchema.parse({ ...project, name: renamed || project.name, description: args.description === undefined ? project.description : asText(args.description, 3000), due: args.due === undefined ? project.due : day(args.due, 'date d’échéance'), status: status ?? project.status });
      change(prev => ({ ...prev, projects: prev.projects.map(item => item.id === project.id ? next : item) }));
      return { result: `Projet « ${next.name} » mis à jour.`, label: `Projet modifié : ${next.name}` };
    }
    case 'create_ticket': {
      const title = asText(args.title, 200) || fail('Indique le titre du ticket.');
      if (data.tickets.length >= 15000) fail('Limite de tickets atteinte.');
      const project = asText(args.project, 100) ? pick(data.projects, asText(args.project, 100), item => item.name, 'projet') : undefined;
      const status = column(data, args.status) ?? data.board.columns.find(item => !item.done) ?? data.board.columns[0];
      const level = priority(data, args.priority) ?? data.board.priorities.find(item => item.id === 'medium') ?? data.board.priorities[0];
      const ticket = ticketSchema.parse({ id: uid(), title, description: asText(args.description, 5000), projectId: project?.id ?? '', status: status.id, priority: level.id, due: day(args.due, 'date d’échéance'), createdAt: now(), order: data.tickets.filter(item => item.status === status.id).length, checklist: asList(args.checklist, 100, 300).map(item => ({ id: uid(), text: item, done: false })) });
      change(prev => ({ ...prev, tickets: [...prev.tickets, ticket] }));
      return { result: `Ticket « ${ticket.title} » créé${project ? ` dans le projet « ${project.name} »` : ''} (${status.name}, priorité ${level.name.toLocaleLowerCase('fr')}${ticket.due ? `, échéance ${longDay(ticket.due)}` : ''}).`, label: `Ticket créé : ${ticket.title}` };
    }
    case 'update_ticket': {
      const wanted = asText(args.ticket, 200), open = data.tickets.filter(item => !ticketDone(item, data));
      // An open ticket wins over a finished one with the same title.
      const ticket = open.some(item => fold(item.title) === fold(wanted)) ? pick(open, wanted, item => item.title, 'ticket') : pick(data.tickets, wanted, item => item.title, 'ticket');
      const status = column(data, args.status), level = priority(data, args.priority), project = asText(args.project, 100) ? pick(data.projects, asText(args.project, 100), item => item.name, 'projet') : undefined;
      const added = asList(args.add_checklist, 100, 300).map(item => ({ id: uid(), text: item, done: false })), comment = asText(args.comment, 5000);
      const next = ticketSchema.parse({ ...ticket, title: asText(args.title, 200) || ticket.title, description: args.description === undefined ? ticket.description : asText(args.description, 5000), status: status?.id ?? ticket.status, priority: level?.id ?? ticket.priority, due: args.due === undefined ? ticket.due : day(args.due, 'date d’échéance'), projectId: project?.id ?? ticket.projectId,
        order: status && status.id !== ticket.status ? data.tickets.filter(item => item.status === status.id).length : ticket.order, checklist: [...ticket.checklist, ...added].slice(0, 100), comments: comment ? [...ticket.comments, { id: uid(), body: comment, author: context.agent.name.slice(0, 70), at: now() }].slice(-500) : ticket.comments });
      change(prev => ({ ...prev, tickets: prev.tickets.map(item => item.id === ticket.id ? next : item) }));
      const done = status?.done && !ticketDone(ticket, data);
      return { result: `Ticket « ${next.title} » mis à jour${status ? ` : statut ${status.name}` : ''}${args.due !== undefined && next.due ? `, échéance ${longDay(next.due)}` : ''}.`, label: done ? `Ticket terminé : ${next.title}` : `Ticket modifié : ${next.title}` };
    }
    case 'create_note': {
      const title = asText(args.title, 160) || fail('Indique le titre de la note.'), content = asText(args.content, 60_000) || fail('Indique le contenu de la note.');
      if (data.notes.length >= 3000) fail('Limite de notes atteinte.');
      const note = noteSchema.parse({ id: uid(), title, body: context.sanitize(markdownToHtml(content)), format: 'html', pinned: false, updatedAt: now(), tags: asList(args.tags, 12, 30) });
      change(prev => ({ ...prev, notes: [note, ...prev.notes] }));
      return { result: `Note « ${note.title} » créée.`, label: `Note créée : ${note.title}` };
    }
    case 'read_note': {
      const note = pick(data.notes, asText(args.title, 160), item => item.title, 'note'), body = plainNote(note.body, note.format);
      return { result: body ? `Note « ${note.title} » :\n${body.slice(0, 8000)}${body.length > 8000 ? '\n… (suite non affichée)' : ''}` : `La note « ${note.title} » est vide.`, label: `Note lue : ${note.title}` };
    }
    case 'update_note': {
      const note = pick(data.notes, asText(args.title, 160), item => item.title, 'note'), content = asText(args.content, 60_000) || fail('Indique le texte à écrire.');
      const replace = /rempl|replace/.test(fold(asText(args.mode, 20))), html = context.sanitize(markdownToHtml(content));
      const body = replace ? html : `${note.format === 'html' ? note.body : context.sanitize(markdownToHtml(note.body))}${html}`;
      const next = noteSchema.parse({ ...note, body, format: 'html', updatedAt: now() });
      change(prev => ({ ...prev, notes: prev.notes.map(item => item.id === note.id ? next : item) }));
      return { result: `Note « ${note.title} » ${replace ? 'remplacée' : 'complétée'}.`, label: `Note modifiée : ${note.title}` };
    }
    case 'create_event': {
      const title = asText(args.title, 160) || fail('Indique le titre de l’événement.'), date = day(args.date) || fail('Indique la date de l’événement (AAAA-MM-JJ).');
      const time = asTime(args.time) || fail('Indique l’heure au format HH:MM.');
      if (data.events.length >= 5000) fail('Limite d’événements atteinte.');
      const event = eventSchema.parse({ id: uid(), title, date, time, duration: Math.max(5, Math.min(1440, Math.round(Number(args.duration) || 60))), kind: 'personal', location: asText(args.location, 300), color: '', series: '' });
      change(prev => ({ ...prev, events: [...prev.events, event] }));
      return { result: `Événement « ${event.title} » ajouté : ${longDay(event.date)} (${event.date}) à ${event.time}, ${event.duration} min.`, label: `Événement ajouté : ${event.title}, ${longDay(event.date)} à ${event.time}` };
    }
    case 'update_event': {
      // Among events with the same title (a series), the next one to come is meant, unless a date is given.
      const today = localDate(clock), on = day(args.on, 'date actuelle');
      const ordered = [...data.events].filter(item => !on || item.date === on).sort((a, b) => Number(a.date < today) - Number(b.date < today) || (a.date < today ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date)) || a.time.localeCompare(b.time));
      const event = pick(ordered, asText(args.event, 160), item => item.title, 'événement');
      const next = eventSchema.parse({ ...event, title: asText(args.title, 160) || event.title, date: day(args.date) || event.date, time: asTime(args.time) || event.time, duration: args.duration === undefined ? event.duration : Math.max(5, Math.min(1440, Math.round(Number(args.duration) || event.duration))), location: args.location === undefined ? event.location : asText(args.location, 300) });
      change(prev => ({ ...prev, events: prev.events.map(item => item.id === event.id ? next : item) }));
      return { result: `Événement « ${next.title} » : désormais ${longDay(next.date)} (${next.date}) à ${next.time}, ${next.duration} min.`, label: `Événement modifié : ${next.title}, ${longDay(next.date)} à ${next.time}` };
    }
    case 'add_link': {
      const title = asText(args.name, 80) || fail('Indique le nom du lien.'), url = asText(args.url, 2048);
      if (!/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(url)) fail('Indique une adresse complète commençant par https://.');
      if (data.resources.some(item => item.url.replace(/\/+$/, '') === url.replace(/\/+$/, ''))) fail('Ce lien est déjà enregistré.');
      if (data.resources.length >= 2000) fail('Limite de liens atteinte.');
      const link = resourceSchema.parse({ id: uid(), name: title, url, category: 'dev', note: asText(args.note, 160) });
      change(prev => ({ ...prev, resources: [...prev.resources, link] }));
      return { result: `Lien « ${link.name} » enregistré.`, label: `Lien ajouté : ${link.name}` };
    }
    case 'search_workspace': {
      const query = asText(args.query, 100) || fail('Indique quoi chercher.'), key = fold(query), has = (...values: string[]) => values.some(value => fold(value).includes(key));
      const projectName = new Map(data.projects.map(project => [project.id, project.name]));
      const around = (value: string) => { const flat = value.replace(/\s+/g, ' ').trim(), at = fold(flat).indexOf(key); return at < 0 ? flat.slice(0, 100) : `${at > 40 ? '…' : ''}${flat.slice(Math.max(0, at - 40), at + 80)}`; };
      const found = [
        ...data.projects.filter(item => has(item.name, item.description, item.tags.join(' '))).map(item => `- Projet « ${item.name} »${item.description ? ` — ${around(item.description)}` : ''}`),
        ...data.tickets.filter(item => has(item.title, item.description, item.labels.join(' '), item.checklist.map(task => task.text).join(' '))).map(item => `- Ticket « ${item.title} » [${data.board.columns.find(column => column.id === item.status)?.name ?? item.status}]${projectName.has(item.projectId) ? ` · projet ${projectName.get(item.projectId)}` : ''}${item.due ? ` · échéance ${item.due}` : ''}`),
        ...data.notes.filter(item => has(item.title, plainNote(item.body, item.format), item.tags.join(' '))).map(item => `- Note « ${item.title} » — ${around(plainNote(item.body, item.format))}`),
        ...data.events.filter(item => has(item.title, item.location)).sort((a, b) => a.date.localeCompare(b.date)).map(item => `- Événement « ${item.title} » le ${item.date} à ${item.time}${item.location ? ` · ${item.location}` : ''}`),
        ...data.resources.filter(item => has(item.name, item.url, item.note)).map(item => `- Lien « ${item.name} » : ${item.url}`),
      ];
      return { result: found.length ? `${found.length} résultat${found.length > 1 ? 's' : ''} pour « ${query} » :\n${found.slice(0, 40).join('\n')}${found.length > 40 ? `\n… et ${found.length - 40} autres.` : ''}` : `Rien trouvé pour « ${query} » dans l’espace EpiDesk.`, label: `Recherche : ${query} (${found.length})` };
    }
    case 'list_files': {
      if (!asText(args.path, 500)) return { result: `Dossiers accessibles :\n${context.roots.map(root => `- ${root.alias}`).join('\n') || '(aucun)'}`, label: 'Dossiers accessibles listés' };
      const { root, relative } = locate(asText(args.path, 500), context.roots), entries = await files.list(root.path, relative);
      return { result: entries.length ? `Contenu de ${shown(root, relative)} :\n${entries.map(entry => `- ${entry.name}${entry.dir ? '/' : ` (${entry.size} octets)`}`).join('\n')}` : `${shown(root, relative)} est vide.`, label: `Dossier listé : ${shown(root, relative)}` };
    }
    case 'find_files': {
      const query = asText(args.query, 200) || fail('Indique quoi chercher.'), inside = args.in_content === true || args.in_content === 'true';
      // "The file that contains printf": when no name matches, look inside the files.
      const paths = context.roots.map(root => root.path), byName = await files.find(paths, query, inside), found = byName.length || inside ? byName : await files.find(paths, query, true);
      const alias = (path: string) => context.roots.find(root => fold(root.path) === fold(path))?.alias ?? baseName(path);
      return { result: found.length ? `${found.length} résultat${found.length > 1 ? 's' : ''} pour « ${query} » :\n${found.map(item => `- ${alias(item.root)}/${item.path}${item.line ? `:${item.line}: ${item.text ?? ''}` : ''}`).join('\n')}` : `Aucun fichier trouvé pour « ${query} ».`, label: `Recherche de fichiers : ${query} (${found.length})` };
    }
    case 'read_file': {
      const { root, relative } = locate(asText(args.path, 500) || fail('Indique le chemin du fichier.'), context.roots), file = await files.read(root.path, relative);
      const start = Math.max(1, Math.round(Number(args.start_line) || 1)), lines = file.content.split('\n'), part = lines.slice(start - 1).join('\n'), limit = 12_000;
      const more = part.length > limit || file.truncated;
      return { result: `${shown(root, relative)}${start > 1 ? ` (à partir de la ligne ${start})` : ''} :\n${part.slice(0, limit)}${more ? `\n… (suite non affichée : relis avec start_line ${start + part.slice(0, limit).split('\n').length - 1})` : ''}`, label: `Fichier lu : ${shown(root, relative)}`, root: root.path, path: relative };
    }
    case 'write_file': {
      const { root, relative } = locate(asText(args.path, 500) || fail('Indique le chemin du fichier.'), context.roots);
      if (!relative) fail('Indique un nom de fichier dans le dossier.');
      if (typeof args.content !== 'string' || !args.content) return { result: askContent(shown(root, relative)), label: `Fichier annoncé : ${shown(root, relative)}`, awaiting: { tool: 'write_file', root, relative, shown: shown(root, relative), args: JSON.stringify({ path: shown(root, relative) }) } };
      const content = args.content;
      await mayWrite(root, relative, content);
      const written = await files.write(root.path, relative, content);
      return { result: `Fichier ${shown(root, relative)} ${written.created ? 'créé' : 'remplacé'} (${content.length} caractères).`, label: `Fichier ${written.created ? 'créé' : 'remplacé'} : ${shown(root, relative)}`, root: root.path, path: relative };
    }
    case 'edit_file': {
      const { root, relative } = locate(asText(args.path, 500) || fail('Indique le chemin du fichier.'), context.roots);
      const find = typeof args.find === 'string' && args.find ? args.find : fail('Indique le passage exact à remplacer.'), replace = typeof args.replace === 'string' ? args.replace : '';
      await mayWrite(root, relative, `- ${find}\n+ ${replace}`);
      await files.edit(root.path, relative, find, replace);
      return { result: `Fichier ${shown(root, relative)} modifié.`, label: `Fichier modifié : ${shown(root, relative)}`, root: root.path, path: relative };
    }
    case 'create_artifact': {
      const root = context.roots.find(item => item.alias === ARTIFACTS) ?? fail('Le dossier des artefacts n’est pas disponible.');
      const raw = baseName(asText(args.name, 120)).replace(/[<>:"|?*]/g, '').trim() || 'document', dot = raw.lastIndexOf('.'), stem = dot > 0 ? raw.slice(0, dot) : raw, extension = dot > 0 ? raw.slice(dot) : '.md';
      // Never replace an earlier artifact: a number is added to the name.
      const taken = new Set((await files.list(root.path, '')).map(entry => fold(entry.name)));
      let file = `${stem}${extension}`; for (let index = 2; taken.has(fold(file)) && index < 200; index++) file = `${stem}-${index}${extension}`;
      if (typeof args.content !== 'string' || !args.content) return { result: askContent(`${ARTIFACTS}/${file}`), label: `Fichier annoncé : ${file}`, awaiting: { tool: 'create_artifact', root, relative: file, shown: `${ARTIFACTS}/${file}`, args: JSON.stringify({ name: file }) } };
      await files.write(root.path, file, args.content);
      return { result: `Artefact enregistré : ${ARTIFACTS}/${file}.`, label: `Artefact créé : ${file}`, root: root.path, path: file };
    }
    default: return fail(`Outil inconnu « ${name} ».`);
  }
}

/** Arguments as kept with the conversation: long texts give way to their size, so earlier calls can be shown again to the model without their whole content. */
function compactArgs(args: Record<string, unknown>): string {
  const short = Object.fromEntries(Object.entries(args).slice(0, 12).map(([key, value]) => [key, typeof value === 'string' && value.length > 160 ? `(texte de ${value.length} caractères)` : value]));
  const json = JSON.stringify(short);
  return json.length <= 1200 ? json : '{}';
}
const cut = (value: string, max: number) => value.length > max ? `${value.slice(0, max - 20)}… (suite coupée)` : value;
const working: Record<string, string> = { create_project: 'Crée un projet', update_project: 'Modifie un projet', create_ticket: 'Crée un ticket', update_ticket: 'Modifie un ticket', create_note: 'Rédige une note', read_note: 'Lit une note', update_note: 'Rédige une note', create_event: 'Ajoute un événement', update_event: 'Modifie un événement', add_link: 'Enregistre un lien', search_workspace: 'Cherche dans l’espace', list_files: 'Liste un dossier', find_files: 'Cherche des fichiers', read_file: 'Lit un fichier', write_file: 'Écrit un fichier', edit_file: 'Prépare une modification', create_artifact: 'Rédige un document' };
/** What is shown while the model writes a tool call; a long document says how far it is. */
export const toolStatus = (name: string, size: number) => `${working[name] ?? 'Prépare une action'}…${size >= 300 ? ` ${size.toLocaleString('fr-FR')} caractères` : ''}`;

/** Runs one tool call. Never throws: a failure becomes a message the model can act on. */
export async function runTool(call: ToolCall, context: ToolContext): Promise<{ result: string; step: Step; awaiting?: AwaitedFile }> {
  let args = '{}';
  try {
    const parsed: unknown = call.arguments.trim() ? JSON.parse(call.arguments) : {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new ToolError('Arguments invalides.');
    args = compactArgs(parsed as Record<string, unknown>);
    const done = await execute(call.name, parsed as Record<string, unknown>, context);
    return { result: done.result, awaiting: done.awaiting, step: { tool: call.name.slice(0, 40), label: done.label.slice(0, 400), ok: true, root: done.root, path: done.path, args, result: cut(done.result, 600) } };
  } catch (error) {
    const message = error instanceof SyntaxError ? 'Arguments illisibles (JSON invalide).' : error instanceof ToolError ? error.message : error instanceof Error && error.name === 'ZodError' ? 'Valeur refusée : vérifie les champs (longueur, format).' : String(error instanceof Error ? error.message : error).slice(0, 300);
    return { result: `Erreur : ${message}`, step: { tool: call.name.slice(0, 40), label: message.slice(0, 400), ok: false, args, result: cut(`Erreur : ${message}`, 600) } };
  }
}

/** The file content inside an answer written for a file. A document often comes wrapped in a ```markdown fence (with code
 *  blocks inside it) or after an introducing line; a code file is the fenced block of the answer. */
export function contentFromAnswer(name: string, answer: string): string {
  const lines = answer.replace(/\r\n/g, '\n').trim().split('\n');
  const fences = lines.map((line, index) => /^\s*```/.test(line) ? index : -1).filter(index => index >= 0);
  const between = (from: number, to: number) => lines.slice(from + 1, to).join('\n').trim();
  if (/\.(md|markdown|txt)$/i.test(name) || !/\.[a-z0-9]+$/i.test(name)) {
    const wrapper = fences.find(index => /^\s*```\s*(markdown|md)\s*$/i.test(lines[index])), last = fences.at(-1) ?? -1;
    if (wrapper !== undefined) return `${last > wrapper ? between(wrapper, last) : lines.slice(wrapper + 1).join('\n').trim()}\n`;
    if (fences.length === 2 && fences[0] === 0 && fences[1] === lines.length - 1) return `${between(0, lines.length - 1)}\n`;
    // "Voici la fiche :", a rule, then the document: the introducing line and the rules around the document are dropped.
    const rule = (line: string) => !line.trim() || /^-{3,}$/.test(line.trim()), heading = lines.findIndex(line => /^#{1,6}\s/.test(line));
    const start = heading > 0 && heading <= 4 && /[:：]\s*$/.test(lines[0]) && lines.slice(1, heading).every(rule) ? heading : 0;
    let end = lines.length; while (end > start + 1 && rule(lines[end - 1])) end--;
    return `${lines.slice(start, end).join('\n')}\n`;
  }
  let best = '';
  for (let at = 0; at + 1 < fences.length; at += 2) { const block = between(fences[at], fences[at + 1]); if (block.length > best.length) best = block; }
  return `${best || (fences.length === 1 ? lines.slice(fences[0] + 1).join('\n').trim() : lines.join('\n'))}\n`;
}

/** Saves the answer written for an announced file. Never throws. */
export async function saveAwaited(awaited: AwaitedFile, answer: string, context: ToolContext): Promise<{ step: Step }> {
  const failed = (label: string): { step: Step } => ({ step: { tool: awaited.tool, label, ok: false, args: awaited.args, result: `Erreur : ${label}` } });
  try {
    if (!answer.trim()) return failed(`Le contenu de « ${awaited.shown} » n’a pas été écrit.`);
    const content = contentFromAnswer(awaited.relative, answer), files = context.files ?? { list: agentList, find: agentFind, read: agentRead, write: agentWrite, edit: agentEdit };
    if (awaited.root.alias !== ARTIFACTS && !context.agent.autoWrite && !await context.confirm({ title: `${context.agent.name} veut écrire un fichier`, detail: awaited.shown, preview: content.slice(0, 1500) })) return failed('Refusé par l’utilisateur : le fichier n’a pas été écrit.');
    const written = await files.write(awaited.root.path, awaited.relative, content);
    const label = awaited.tool === 'create_artifact' ? `Artefact créé : ${awaited.relative}` : `Fichier ${written.created ? 'créé' : 'remplacé'} : ${awaited.shown}`;
    return { step: { tool: awaited.tool, label, ok: true, root: awaited.root.path, path: awaited.relative, args: awaited.args, result: `Fichier enregistré : ${awaited.shown}.` } };
  } catch (error) { return failed(String(error instanceof Error ? error.message : error).slice(0, 300)); }
}
