// Desktop reminders: an event about to start, and once a day the deadlines of today and tomorrow.
import { useEffect, useRef } from 'react';
import { native, notify } from './bridge';
import { localDate, ticketDone } from './model';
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
const names = (items: { title: string }[]) => items.length <= 2 ? items.map(item => item.title).join(', ') : `${items[0].title} et ${items.length - 1} autres`;

export function useReminders() {
  const { data, ready } = useStore(), latest = useRef(data), told = useRef(new Set<string>());
  latest.current = data;
  useEffect(() => {
    if (!native || !ready) return;
    const check = () => {
      const workspace = latest.current;
      if (!workspace.settings.notifications) return;
      const clock = new Date(), today = localDate(clock);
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
      const due = dueSoon(workspace, today);
      if (due.today.length) notify(`À rendre aujourd’hui (${due.today.length})`, names(due.today));
      if (due.tomorrow.length) notify(`À rendre demain (${due.tomorrow.length})`, names(due.tomorrow));
    };
    const first = setTimeout(check, 5000), interval = setInterval(check, 60_000);
    return () => { clearTimeout(first); clearInterval(interval); };
  }, [ready]);
}
