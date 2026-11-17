// Desktop reminders: an event about to start, once a day the deadlines of today and tomorrow, and what the user asked to be
// reminded of: a reminder at its time, a checklist still unfinished at the time it was given.
import { useEffect, useRef } from 'react';
import { runAgentAction } from './agent-actions';
import { notify } from './bridge';
import { localDate, momentOf, ticketDone } from './model';
import type { Workspace } from './model';
import { useStore } from './store';

const LEAD_MINUTES = 10;
/** Events of `today` starting within the next ten minutes, with the minutes left. */
export function upcomingEvents(events: Workspace['events'], today: string, minuteOfDay: number) {
  return events.filter(event => event.date === today).map(event => ({ event, wait: Number(event.time.slice(0, 2)) * 60 + Number(event.time.slice(3)) - minuteOfDay })).filter(item => item.wait >= 0 && item.wait <= LEAD_MINUTES);
}
/** Open tickets and unfinished projects due on `today` and on the following day. */
export function dueSoon(data: Pick<Workspace, 'tickets' | 'projects' | 'board'>, today: string) {
  const next = new Date(`${today}T12:00:00`); next.setDate(next.getDate() + 1);
  const tomorrow = localDate(next), items = [...data.tickets.filter(ticket => ticket.due && !ticketDone(ticket, data)).map(ticket => ({ title: ticket.title, due: ticket.due })), ...data.projects.filter(project => project.due && project.status !== 'done').map(project => ({ title: project.name, due: project.due }))];
  return { today: items.filter(item => item.due === today), tomorrow: items.filter(item => item.due === tomorrow) };
}
/** Reminders whose time has come and checklists still unfinished at the time of their reminder, not announced yet. `moment` is AAAA-MM-JJTHH:MM. */
export function dueNow(data: Pick<Workspace, 'reminders' | 'checklists'>, moment: string) {
  return { reminders: data.reminders.filter(item => !item.done && !item.notified && item.at <= moment), checklists: data.checklists.filter(item => item.remindAt && !item.notified && item.remindAt <= moment && item.items.some(step => !step.done)) };
}
const names = (items: { title: string }[]) => items.length <= 2 ? items.map(item => item.title).join(', ') : `${items[0].title} et ${items.length - 1} autres`;

export function useReminders() {
  const { data, ready, update, toast } = useStore(), latest = useRef(data), told = useRef(new Set<string>());
  latest.current = data;
  useEffect(() => {
    if (!ready) return;
    const check = () => {
      const workspace = latest.current, clock = new Date(), today = localDate(clock), desktop = workspace.settings.notifications;
      // What the user asked for is always said in the app; on the desktop too unless notifications are switched off.
      const due = dueNow(workspace, momentOf(clock));
      if (due.reminders.length || due.checklists.length) {
        const projects = new Map(workspace.projects.map(project => [project.id, project.name])), show = { label: 'Voir', run: () => { runAgentAction({ type: 'open', page: 'reminders' }); } };
        for (const item of due.reminders.slice(0, 5)) {
          const late = item.at.slice(0, 10) !== today || Number(item.at.slice(11, 13)) * 60 + Number(item.at.slice(14)) < clock.getHours() * 60 + clock.getMinutes() - 2;
          if (desktop) notify(`Rappel : ${item.title}`, [late ? `Prévu ${item.at.slice(0, 10) === today ? 'à' : `le ${item.at.slice(8, 10)}/${item.at.slice(5, 7)} à`} ${item.at.slice(11)}` : `Il est ${item.at.slice(11)}`, projects.get(item.projectId), item.note].filter(Boolean).join(' · '));
          toast(`Rappel : ${item.title}`, false, show);
        }
        for (const list of due.checklists.slice(0, 5)) {
          const left = list.items.filter(step => !step.done).length;
          if (desktop) notify(`Checklist à finir : ${list.title}`, `${left} étape${left > 1 ? 's' : ''} sur ${list.items.length} à valider`);
          toast(`Checklist à finir : ${list.title} (${left} étape${left > 1 ? 's' : ''})`, false, show);
        }
        const reminders = new Set(due.reminders.map(item => item.id)), lists = new Set(due.checklists.map(item => item.id));
        update(prev => ({ ...prev, reminders: prev.reminders.map(item => reminders.has(item.id) ? { ...item, notified: true } : item), checklists: prev.checklists.map(item => lists.has(item.id) ? { ...item, notified: true } : item) }));
      }
      if (!desktop) return;
      for (const { event, wait } of upcomingEvents(workspace.events, today, clock.getHours() * 60 + clock.getMinutes())) {
        const key = `${event.id}:${event.date}:${event.time}`;
        if (told.current.has(key)) continue;
        told.current.add(key);
        notify(event.title, `${wait === 0 ? 'Commence maintenant' : `Commence dans ${wait} min`}${event.location ? ` · ${event.location}` : ''}`);
      }
      let lastDay = '';
      try { lastDay = localStorage.getItem('epidesk.due-notified') || ''; } catch { /* facultatif */ }
      if (lastDay === today || told.current.has(today)) return;
      told.current.add(today);
      try { localStorage.setItem('epidesk.due-notified', today); } catch { /* facultatif */ }
      const soon = dueSoon(workspace, today);
      if (soon.today.length) notify(`À rendre aujourd’hui (${soon.today.length})`, names(soon.today));
      if (soon.tomorrow.length) notify(`À rendre demain (${soon.tomorrow.length})`, names(soon.tomorrow));
    };
    const first = setTimeout(check, 3000), interval = setInterval(check, 20_000);
    return () => { clearTimeout(first); clearInterval(interval); };
  }, [ready, update, toast]);
}
