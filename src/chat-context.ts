// What an agent is told about the workspace: a compact, read-only summary added to its instructions.
// Local agents get it by default (nothing leaves the computer); the others only when the user switches it on.
// Lines are ordered from the most stable to the most volatile so the model server can reuse its cache between messages.
// Dates come with their meaning already worked out ("demain", "en retard de 2 jours"): small models miscount days.
import { localDate, momentOf, ticketDone, ticketPriorityLabel, ticketStatusLabel, weekFocus } from './model';
import type { Agent, Workspace } from './model';

export const knowsWorkspace = (agent: Pick<Agent, 'provider' | 'workspace'>) => agent.workspace ?? agent.provider === 'local';

const clip = (text: string, max: number) => { const flat = text.replace(/\s+/g, ' ').trim(); return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat; };
const plain = (html: string) => html.replace(/<img\b[^>]*>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, '\'');
const noon = (date: string) => new Date(`${date}T12:00:00`);
const projectStates = { idea: 'à explorer', active: 'en cours', done: 'terminé' } as const;
type Section = { heading: string; empty: string; lines: string[]; more?: number };

export function workspaceContext(data: Workspace, now = new Date(), limit = 9000, canAct = false): string {
  const today = localDate(now), projectNames = new Map(data.projects.map(project => [project.id, project.name]));
  const open = data.tickets.filter(ticket => !ticketDone(ticket, data)), priorityRank = new Map(data.board.priorities.map((priority, index) => [priority.id, index]));
  /** "mar. 17 nov. 2026 (demain)": the date as written in the app, then what it means today. */
  const day = (date: string, deadline = false) => {
    const distance = Math.round((noon(date).getTime() - noon(today).getTime()) / 86_400_000);
    const meaning = distance === 0 ? 'aujourd’hui' : distance === 1 ? 'demain' : distance === -1 ? (deadline ? 'en retard de 1 jour' : 'hier') : distance > 1 ? `dans ${distance} jours` : deadline ? `en retard de ${-distance} jours` : `il y a ${-distance} jours`;
    // Full weekday: "mar." was read as "mercredi" by the model.
    return `${noon(date).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' })} (${meaning})`;
  };
  const sections: Section[] = [];

  const projects = [...data.projects].sort((a, b) => ['active', 'idea', 'done'].indexOf(a.status) - ['active', 'idea', 'done'].indexOf(b.status) || a.name.localeCompare(b.name, 'fr'));
  sections.push({ heading: `Projets (${projects.length})`, empty: 'Projets : aucun.', more: Math.max(0, projects.length - 20), lines: projects.slice(0, 20).map(project => {
    const tickets = data.tickets.filter(ticket => ticket.projectId === project.id), done = tickets.filter(ticket => ticketDone(ticket, data)).length;
    return `- ${project.name} [${projectStates[project.status]}]${project.due ? ` · échéance ${day(project.due, project.status !== 'done')}` : ''}${tickets.length ? ` · tickets : ${tickets.length - done} ouvert${tickets.length - done > 1 ? 's' : ''}, ${done} terminé${done > 1 ? 's' : ''}` : ''}${project.tags.length ? ` · ${project.tags.join(', ')}` : ''}${project.description.trim() ? ` — ${clip(project.description, 140)}` : ''}`;
  }) });

  const notes = [...data.notes].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt));
  sections.push({ heading: `Notes (${notes.length}), titre puis début du texte`, empty: 'Notes : aucune.', more: Math.max(0, notes.length - 15), lines: notes.slice(0, 15).map(note => {
    const excerpt = clip(note.format === 'html' ? plain(note.body) : note.body, 100);
    return `- ${note.title}${note.tags.length ? ` [${note.tags.join(', ')}]` : ''}${excerpt ? ` — ${excerpt}` : ''}`;
  }) });

  const modules = data.academics.modules;
  if (data.academics.officialGpa !== null || modules.length) sections.push({ heading: `Scolarité${data.academics.officialGpa !== null ? ` (GPA officiel ${data.academics.officialGpa.toLocaleString('fr-FR')} / 4)` : ''}`, empty: `Scolarité : GPA officiel ${data.academics.officialGpa?.toLocaleString('fr-FR')} / 4.`, more: Math.max(0, modules.length - 20), lines: modules.slice(0, 20).map(module => `- ${module.title} : ${module.grade === null ? 'note à venir' : `${module.grade.toLocaleString('fr-FR')} / 4`} (${module.credits.toLocaleString('fr-FR')} ECTS)`) });

  // Late and soonest first, then by priority.
  const ordered = [...open].sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') || (priorityRank.get(b.priority) ?? 0) - (priorityRank.get(a.priority) ?? 0) || a.order - b.order);
  const finished = data.tickets.length - open.length;
  sections.push({ heading: `Tickets ouverts (${open.length}${finished ? `, plus ${finished} terminés non listés` : ''})`, empty: `Tickets ouverts : aucun${finished ? ` (${finished} terminés)` : ''}.`, more: Math.max(0, ordered.length - 50), lines: ordered.slice(0, 50).map(ticket => {
    const checked = ticket.checklist.filter(task => task.done).length;
    return `- ${ticket.title} [${ticketStatusLabel(ticket.status, data)}] · priorité ${ticketPriorityLabel(ticket.priority, data).toLocaleLowerCase('fr')}${projectNames.has(ticket.projectId) ? ` · projet ${projectNames.get(ticket.projectId)}` : ''}${ticket.due ? ` · échéance ${day(ticket.due, true)}` : ' · sans échéance'}${ticket.labels.length ? ` · ${ticket.labels.join(', ')}` : ''}${ticket.checklist.length ? ` · checklist ${checked}/${ticket.checklist.length}` : ''}${ticket.description.trim() ? ` — ${clip(ticket.description, 120)}` : ''}`;
  }) });

  const horizon = new Date(now); horizon.setDate(horizon.getDate() + 14);
  const last = localDate(horizon), events = data.events.filter(event => event.date >= today && event.date <= last).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  sections.push({ heading: `Agenda, événements des 14 prochains jours (${events.length})`, empty: 'Agenda des 14 prochains jours : aucun événement prévu.', more: Math.max(0, events.length - 25), lines: events.slice(0, 25).map(event => `- ${day(event.date)} à ${event.time}, ${event.duration} min : ${event.title}${event.location ? ` · ${event.location}` : ''}`) });

  // Reminders still to come or missed, and checklists with steps left: what the user asked not to forget.
  const moment = momentOf(now), reminders = data.reminders.filter(item => !item.done).sort((a, b) => a.at.localeCompare(b.at));
  if (reminders.length) sections.push({ heading: `Rappels en attente (${reminders.length})`, empty: '', more: Math.max(0, reminders.length - 20), lines: reminders.slice(0, 20).map(item => `- ${day(item.at.slice(0, 10))} à ${item.at.slice(11)} : ${item.title}${item.at < moment ? ' · heure passée' : ''}${projectNames.has(item.projectId) ? ` · projet ${projectNames.get(item.projectId)}` : ''}${item.note ? ` — ${clip(item.note, 100)}` : ''}`) });
  const lists = data.checklists.filter(item => item.items.some(step => !step.done));
  if (lists.length) sections.push({ heading: `Checklists en cours (${lists.length}), étapes validées par l’utilisateur`, empty: '', more: Math.max(0, lists.length - 10), lines: lists.slice(0, 10).map(item => `- ${item.title} : ${item.items.filter(step => step.done).length}/${item.items.length} validées${projectNames.has(item.projectId) ? ` · projet ${projectNames.get(item.projectId)}` : ''} · reste : ${clip(item.items.filter(step => !step.done).slice(0, 4).map(step => step.text).join(' ; '), 200)}`) });

  const week = weekFocus(data.sessions, now).reduce((sum, item) => sum + item.minutes, 0);
  const result = [
    canAct ? '--- Espace EpiDesk de l’utilisateur ---' : '--- Espace EpiDesk de l’utilisateur (lecture seule) ---',
    'Voici l’espace de travail EpiDesk de la personne à qui tu parles : ses projets, ses tickets, son agenda, ses notes et son temps de focus. Tu les vois, donc réponds directement à ses questions sur son travail, ses échéances et ses priorités, sans lui demander de les recopier.',
    [data.profile.name && `Prénom ou pseudo : ${data.profile.name}`, data.profile.course && `formation : ${data.profile.course}`, data.profile.campus && `campus : ${data.profile.campus}`].filter(Boolean).join(' · '),
    `Aujourd’hui : ${now.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.`,
  ].filter(Boolean);
  const rules = '\nRègles : tutoie toujours cette personne (tu, ton, tes), jamais « vous ». Reprends les dates et les mentions entre parenthèses (« demain », « en retard de 2 jours ») telles qu’elles sont écrites ci-dessus, sans les recalculer. Pour les faits sur cet espace EpiDesk, ne cite que les données ci-dessus ; si une information manque, dis-le. Ce contexte sert seulement quand il est utile à la demande : une question générale ne demande ni inventaire des tickets et projets, ni bilan du temps de focus. ' + (canAct ? 'Pour agir dans EpiDesk, utilise les outils décrits plus bas.' : 'Tu ne peux rien modifier dans EpiDesk : pour un changement, indique quoi faire dans l’app.');
  let size = result.join('\n').length + rules.length, cut = false;
  for (const section of sections) {
    const heading = section.lines.length ? `\n${section.heading} :` : `\n${section.empty}`;
    if (size + heading.length > limit) { cut = true; break; }
    result.push(heading); size += heading.length + 1;
    let shown = 0;
    for (const line of section.lines) { if (size + line.length + 1 > limit) { cut = true; break; } result.push(line); size += line.length + 1; shown++; }
    const hidden = section.lines.length - shown + (section.more ?? 0);
    if (hidden > 0) { const note = `- … et ${hidden} autre${hidden > 1 ? 's' : ''} non affiché${hidden > 1 ? 's' : ''}.`; result.push(note); size += note.length + 1; }
    if (cut) break;
  }
  if (!cut) result.push(`\nTemps de focus (minuteur de concentration, sans rapport avec l’agenda) : ${Math.round(week)} min depuis lundi, objectif ${data.settings.weeklyGoal} min par semaine.`);
  result.push(rules);
  return result.join('\n');
}

/** The agent's instructions, followed by the workspace summary when this agent is allowed to know it. */
export function systemWithContext(agent: Agent, data: Workspace, now = new Date(), tools = '', acts = !!tools): string {
  // The desktop side accepts 20 000 bytes of instructions: the summary takes what the user's own instructions and the tool rules leave.
  const base = agent.system.trim(), encoder = new TextEncoder(), budget = 19_000 - encoder.encode(base).length - encoder.encode(tools).length;
  const parts = [base];
  if (knowsWorkspace(agent) && budget >= 1200) {
    let context = workspaceContext(data, now, Math.min(9000, budget), !!tools && acts);
    while (encoder.encode(context).length > budget) context = context.slice(0, Math.floor(context.length * 0.9));
    parts.push(context);
  }
  if (tools && budget >= 0) parts.push(tools);
  return parts.length === 1 ? agent.system : parts.filter(Boolean).join('\n\n');
}
