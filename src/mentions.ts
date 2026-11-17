// What the message field understands besides plain text. "@" names something to share with the message: an item of the
// workspace (a project, a ticket, a note, an event, a link), a whole view of it (all the tickets, the agenda…), or a file
// of the folders the agent may reach. Its content then travels with the message, so the agent has it without looking for it.
// "/tool", anywhere in a message, asks the agent to start with that tool.
import { describeMoment, localDate, momentOf, ticketDone, ticketPriorityLabel, ticketStatusLabel } from './model';
import type { Workspace } from './model';

export type MentionKind = 'project' | 'ticket' | 'note' | 'event' | 'link' | 'view' | 'file';
/** `root`, `path`, `shown` and `content` belong to files: where the file is, how it is written for the agent, what it holds once read. */
export type Mention = { kind: MentionKind; id: string; label: string; detail?: string; root?: string; path?: string; shown?: string; content?: string };
export const mentionKinds: Record<MentionKind, string> = { project: 'Projet', ticket: 'Ticket', note: 'Note', event: 'Événement', link: 'Lien', view: 'Espace', file: 'Fichier' };
const fold = (value: string) => value.toLocaleLowerCase('fr').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
const plain = (body: string, format: string) => format === 'html' ? body.replace(/<img\b[^>]*>/gi, ' ').replace(/<\/(p|div|li|h1|h2|h3|blockquote|pre)>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/\n{3,}/g, '\n\n').trim() : body;
const day = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };
const clip = (text: string, max: number) => { const flat = text.replace(/\s+/g, ' ').trim(); return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat; };
const projectStates = { idea: 'à explorer', active: 'en cours', done: 'terminé' } as const;
/** Whole parts of the workspace: always there to name, even in an empty workspace. */
const VIEWS: Mention[] = [
  { kind: 'view', id: 'tickets', label: 'Tous mes tickets', detail: 'ouverts et terminés' },
  { kind: 'view', id: 'agenda', label: 'Mon agenda', detail: 'les 60 prochains jours' },
  { kind: 'view', id: 'notes', label: 'Toutes mes notes', detail: 'titres et débuts' },
  { kind: 'view', id: 'projects', label: 'Tous mes projets', detail: 'avec leurs tickets' },
  { kind: 'view', id: 'grades', label: 'Ma scolarité', detail: 'modules et GPA' },
  { kind: 'view', id: 'reminders', label: 'Mes rappels', detail: 'rappels et checklists' },
];

/** Everything of the workspace that can be named with "@", the most useful first inside each kind: open tickets, events to come. */
export function mentionItems(data: Workspace, now = new Date()): Mention[] {
  const today = localDate(now), projects = new Map(data.projects.map(project => [project.id, project.name]));
  const tickets = [...data.tickets].sort((a, b) => Number(ticketDone(a, data)) - Number(ticketDone(b, data)) || b.createdAt.localeCompare(a.createdAt));
  const events = [...data.events].sort((a, b) => Number(a.date < today) - Number(b.date < today) || (a.date < today ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date)) || a.time.localeCompare(b.time));
  return [
    ...data.projects.map(item => ({ kind: 'project' as const, id: item.id, label: item.name, detail: projectStates[item.status] })),
    ...tickets.map(item => ({ kind: 'ticket' as const, id: item.id, label: item.title, detail: [ticketStatusLabel(item.status, data), projects.get(item.projectId)].filter(Boolean).join(' · ') })),
    ...data.notes.map(item => ({ kind: 'note' as const, id: item.id, label: item.title, detail: item.tags.join(', ') })),
    ...events.map(item => ({ kind: 'event' as const, id: item.id, label: item.title, detail: `${new Date(`${item.date}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })} ${item.time}` })),
    // Whole views come before the links: they are what a nearly empty workspace has most to offer.
    ...VIEWS,
    ...data.resources.map(item => ({ kind: 'link' as const, id: item.id, label: item.name, detail: host(item.url) })),
  ];
}
/** What the list shows. Nothing typed yet: some of each kind, then whatever is left, so that a small workspace is shown whole.
 *  Letters typed: names that start with them, names that contain them, then every item of a kind named that way ("@lien"). */
export function searchMentions(items: Mention[], query: string, limit = 12): Mention[] {
  const key = fold(query);
  if (!key) {
    const quota: Record<MentionKind, number> = { project: 3, ticket: 3, note: 2, event: 2, view: 6, link: 2, file: 0 }, first: Mention[] = [], rest: Mention[] = [];
    for (const item of items) { if (quota[item.kind] > 0) { quota[item.kind]--; first.push(item); } else rest.push(item); }
    const kinds = Object.keys(quota), shown = [...first, ...rest.slice(0, Math.max(0, 14 - first.length))];
    return shown.sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind));
  }
  const starts = items.filter(item => fold(item.label).startsWith(key)), inside = items.filter(item => !fold(item.label).startsWith(key) && fold(item.label).includes(key));
  const kind = key.length >= 3 ? items.filter(item => fold(mentionKinds[item.kind]).startsWith(key) && !fold(item.label).includes(key)) : [];
  return [...starts, ...inside, ...kind].slice(0, limit);
}
const opensWord = (text: string, at: number) => at === 0 || /[\s(«"'’]/.test(text[at - 1]);
/** What is being typed at the cursor: "@" and the beginning of a name, or "/" and the beginning of a tool. Both start a word. */
export function triggerAt(text: string, caret: number): { sign: '@' | '/'; start: number; query: string } | null {
  const before = text.slice(0, caret), slash = /(?:^|\s)\/([\p{L}_]*)$/u.exec(before);
  if (slash) return { sign: '/', start: before.length - slash[1].length - 1, query: slash[1].toLowerCase() };
  const at = before.lastIndexOf('@');
  if (at < 0 || !opensWord(before, at)) return null;
  const query = before.slice(at + 1);
  // A name may hold spaces ("Mini shell"), so the search goes on after one; it stops at the end of a line or after a trailing space.
  return query.length > 40 || /\n/.test(query) || /\s$/.test(query) ? null : { sign: '@', start: at, query };
}
/** The items a text names with "@". Those picked from the menu win when several share a name (and files only come from it);
 *  a name of the workspace typed by hand in full works too. */
export function mentionsIn(text: string, items: Mention[], picked: Mention[] = []): Mention[] {
  const found: Mention[] = [], pool = [...picked.filter(pick => pick.kind === 'file' || items.some(item => item.kind === pick.kind && item.id === pick.id)), ...items];
  for (let at = text.indexOf('@'); at >= 0 && found.length < 8; at = text.indexOf('@', at + 1)) {
    if (!opensWord(text, at)) continue;
    let best: Mention | undefined;
    for (const item of pool) {
      const end = at + 1 + item.label.length;
      if (!item.label || item.label.length <= (best?.label.length ?? 0) || fold(text.slice(at + 1, end)) !== fold(item.label)) continue;
      // "@Mini shellfish" does not name "Mini shell".
      if (end < text.length && /[\p{L}\p{N}_]/u.test(text[end])) continue;
      best = item;
    }
    if (best && !found.some(item => item.kind === best!.kind && item.id === best!.id)) found.push(best);
  }
  return found;
}
function describeView(data: Workspace, id: string, now: Date): string {
  const today = localDate(now), projects = new Map(data.projects.map(project => [project.id, project.name]));
  if (id === 'tickets') {
    const open = data.tickets.filter(ticket => !ticketDone(ticket, data)), done = data.tickets.filter(ticket => ticketDone(ticket, data));
    const line = (ticket: Workspace['tickets'][number]) => `- ${ticket.title} [${ticketStatusLabel(ticket.status, data)}] · priorité ${ticketPriorityLabel(ticket.priority, data).toLocaleLowerCase('fr')}${projects.has(ticket.projectId) ? ` · projet ${projects.get(ticket.projectId)}` : ''}${ticket.due ? ` · échéance ${day(ticket.due)}` : ''}`;
    return `Tous les tickets (${open.length} ouvert${open.length > 1 ? 's' : ''}, ${done.length} terminé${done.length > 1 ? 's' : ''})${open.length ? ` :\n${open.slice(0, 60).map(line).join('\n')}` : ' : aucun ticket ouvert.'}${done.length ? `\nTerminés : ${done.slice(0, 30).map(ticket => ticket.title).join(' ; ')}` : ''}`;
  }
  if (id === 'agenda') {
    const last = localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 60, 12)), events = data.events.filter(event => event.date >= today && event.date <= last).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
    return `Agenda des 60 prochains jours${events.length ? ` :\n${events.slice(0, 60).map(event => `- ${day(event.date)} à ${event.time}, ${event.duration} min : ${event.title}${event.location ? ` · ${event.location}` : ''}`).join('\n')}` : ' : aucun événement prévu.'}`;
  }
  if (id === 'notes') return `Toutes les notes (${data.notes.length})${data.notes.length ? ` :\n${data.notes.slice(0, 40).map(note => `- ${note.title}${note.tags.length ? ` [${note.tags.join(', ')}]` : ''}${plain(note.body, note.format) ? ` — ${clip(plain(note.body, note.format), 160)}` : ''}`).join('\n')}` : ' : aucune note.'}`;
  if (id === 'projects') return `Tous les projets (${data.projects.length})${data.projects.length ? ` :\n${data.projects.slice(0, 40).map(project => { const tickets = data.tickets.filter(ticket => ticket.projectId === project.id), done = tickets.filter(ticket => ticketDone(ticket, data)).length; return `- ${project.name} [${projectStates[project.status]}]${project.due ? ` · échéance ${day(project.due)}` : ''}${tickets.length ? ` · tickets : ${tickets.length - done} ouvert${tickets.length - done > 1 ? 's' : ''}, ${done} terminé${done > 1 ? 's' : ''}` : ''}${project.description.trim() ? ` — ${clip(project.description, 160)}` : ''}`; }).join('\n')}` : ' : aucun projet.'}`;
  if (id === 'grades') {
    const { modules, officialGpa, semester } = data.academics;
    return `Scolarité (${semester})${officialGpa !== null ? ` · GPA officiel ${officialGpa} / 4` : ''}${modules.length ? ` :\n${modules.slice(0, 60).map(module => `- ${module.title} : ${module.grade === null ? 'note à venir' : `${module.grade} / 4`} (${module.credits} ECTS)`).join('\n')}` : ' : aucun module enregistré.'}`;
  }
  if (id === 'reminders') {
    const moment = momentOf(now), open = data.reminders.filter(item => !item.done).sort((a, b) => a.at.localeCompare(b.at)), done = data.reminders.filter(item => item.done);
    return [`Rappels (${open.length} en attente, ${done.length} fait${done.length > 1 ? 's' : ''})${open.length ? ` :\n${open.slice(0, 60).map(item => `- ${describeMoment(item.at, now)} : ${item.title}${item.at < moment ? ' · heure passée' : ''}${projects.has(item.projectId) ? ` · projet ${projects.get(item.projectId)}` : ''}${item.note ? ` — ${clip(item.note, 160)}` : ''}`).join('\n')}` : ' : aucun rappel en attente.'}`,
      `Checklists (${data.checklists.length})${data.checklists.length ? ` :\n${data.checklists.slice(0, 20).map(list => `- ${list.title} (${list.items.filter(step => step.done).length}/${list.items.length} validées)${projects.has(list.projectId) ? ` · projet ${projects.get(list.projectId)}` : ''}\n${list.items.slice(0, 30).map(step => `  [${step.done ? 'x' : ' '}] ${step.text}`).join('\n')}`).join('\n')}` : ' : aucune.'}`].join('\n');
  }
  return '';
}
function describe(data: Workspace, mention: Pick<Mention, 'kind' | 'id'> & Partial<Mention>, now: Date): string {
  if (mention.kind === 'view') return describeView(data, mention.id, now);
  // A file is shared as it was read when picked; not read yet (or too big to share whole): the agent is told where it is.
  if (mention.kind === 'file') return mention.content === undefined ? `Fichier : ${mention.shown ?? mention.label} (à lire avec read_file)` : `Fichier : ${mention.shown ?? mention.label}\n${mention.content}`;
  if (mention.kind === 'project') {
    const project = data.projects.find(item => item.id === mention.id);
    if (!project) return '';
    const tickets = data.tickets.filter(ticket => ticket.projectId === project.id);
    return `Projet : ${project.name}\n${project.description}${tickets.length ? '\nTickets :\n' + tickets.slice(0, 20).map(ticket => `- [${ticketStatusLabel(ticket.status, data)}] ${ticket.title}${ticket.description ? ': ' + ticket.description.slice(0, 400) : ''}`).join('\n') : ''}`;
  }
  if (mention.kind === 'ticket') {
    const ticket = data.tickets.find(item => item.id === mention.id);
    if (!ticket) return '';
    const project = data.projects.find(item => item.id === ticket.projectId);
    return [`Ticket : ${ticket.title} [${ticketStatusLabel(ticket.status, data)}] · priorité ${ticketPriorityLabel(ticket.priority, data).toLocaleLowerCase('fr')}${project ? ` · projet ${project.name}` : ''}${ticket.due ? ` · échéance ${day(ticket.due)}` : ''}`,
      ticket.labels.length ? `Étiquettes : ${ticket.labels.join(', ')}` : '', ticket.description.trim() ? `Description :\n${ticket.description.trim().slice(0, 2500)}` : '',
      ticket.checklist.length ? `Sous-tâches :\n${ticket.checklist.map(item => `- [${item.done ? 'x' : ' '}] ${item.text}`).join('\n')}` : '', ticket.comments.length ? `Commentaires :\n${ticket.comments.slice(-5).map(item => `- ${item.author || 'Moi'} : ${item.body.slice(0, 300)}`).join('\n')}` : ''].filter(Boolean).join('\n');
  }
  if (mention.kind === 'note') {
    const note = data.notes.find(item => item.id === mention.id);
    if (!note) return '';
    const body = plain(note.body, note.format);
    return `Note : ${note.title}${note.tags.length ? ` [${note.tags.join(', ')}]` : ''}\n${body ? `${body.slice(0, 3000)}${body.length > 3000 ? '\n… (suite non partagée)' : ''}` : '(note vide)'}`;
  }
  if (mention.kind === 'event') {
    const event = data.events.find(item => item.id === mention.id);
    return event ? `Événement : ${event.title}\n${day(event.date)} à ${event.time}, ${event.duration} min${event.location ? ` · ${event.location}` : ''}` : '';
  }
  const link = data.resources.find(item => item.id === mention.id);
  return link ? `Lien : ${link.name}\n${link.url}${link.note ? `\n${link.note}` : ''}` : '';
}
/** What is shared with a message for what it names: each thing in full, within a size the local model can take. */
export function mentionContext(data: Workspace, mentions: (Pick<Mention, 'kind' | 'id'> & Partial<Mention>)[], limit = 9000, now = new Date()): string {
  const text = mentions.map(mention => describe(data, mention, now)).filter(Boolean).join('\n\n');
  return text.length > limit ? `${text.slice(0, limit)}\n… (suite non partagée)` : text;
}
/** Tools whose name holds what was typed after "/", then those whose description does ("/cherche" finds the searches). */
export function searchTools<T extends { name: string; description: string }>(tools: T[], query: string): T[] {
  const key = fold(query);
  if (!key) return tools;
  const named = tools.filter(item => item.name.includes(key));
  return [...named, ...tools.filter(item => !item.name.includes(key) && fold(item.description).includes(key))];
}
/** "cherche /web_search la dernière version de Rust": the first tool the message asks for, and the message without it.
 *  Null when it names no tool on offer: a path ("src/main.c") or a word after a slash stays plain text. */
export function forcedTool(text: string, tools: string[]): { tool: string; rest: string } | null {
  for (const found of text.matchAll(/(^|\s)\/([a-z_]+)(?=\s|$)/gi)) {
    const tool = found[2].toLowerCase();
    if (tools.includes(tool)) return { tool, rest: `${text.slice(0, found.index + found[1].length)}${text.slice(found.index + found[0].length)}`.replace(/[ \t]{2,}/g, ' ').trim() };
  }
  return null;
}
