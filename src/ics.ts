// Reads iCalendar files (.ics) into agenda events. Times with a time zone name are kept as written (wall-clock time),
// UTC times are converted to this computer's time, recurring events are expanded (at most one year, 366 occurrences).
export type ImportedEvent = { title: string; date: string; time: string; duration: number; location: string; series: string };
type Property = { params: Record<string, string>; value: string };

const pad = (value: number) => String(value).padStart(2, '0');
const dayKey = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const unescapeText = (value: string) => value.replace(/\\([nN,;\\])/g, (_, char: string) => char.toLowerCase() === 'n' ? ' ' : char).replace(/\s+/g, ' ').trim();
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/** Local wall-clock date of a DTSTART/DTEND value; `allDay` when it carries no time. */
function readMoment(property: Property | undefined): { at: Date; allDay: boolean } | null {
  const match = property && /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(property.value.trim());
  if (!match) return null;
  const [, year, month, day, hour, minute, , utc] = match;
  const allDay = hour === undefined;
  const at = utc ? new Date(Date.UTC(+year, +month - 1, +day, +hour, +minute)) : new Date(+year, +month - 1, +day, allDay ? 12 : +hour, allDay ? 0 : +minute);
  return Number.isNaN(at.getTime()) || at.getFullYear() < 1970 || at.getFullYear() > 2200 ? null : { at, allDay };
}
function readDuration(value: string | undefined) {
  const match = value && /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$/.exec(value.trim());
  return match ? (+(match[1] || 0) * 7 + +(match[2] || 0)) * 1440 + +(match[3] || 0) * 60 + +(match[4] || 0) : 0;
}
/** Start dates of a recurring event (first occurrence included), in local time. */
function occurrences(start: Date, rule: string, limit: number): Date[] {
  const parts = Object.fromEntries(rule.split(';').map(part => { const [key, value = ''] = part.split('='); return [key.toUpperCase(), value.toUpperCase()]; }));
  const frequency = parts.FREQ, interval = Math.max(1, Math.min(366, Number.parseInt(parts.INTERVAL || '1', 10) || 1));
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(frequency)) return [start];
  const horizon = new Date(start); horizon.setFullYear(horizon.getFullYear() + 1);
  const until = readMoment(parts.UNTIL ? { params: {}, value: parts.UNTIL } : undefined);
  const untilEnd = until ? new Date(until.at.getTime() + (until.allDay ? 12 * 3600_000 : 0)) : null;
  const end = untilEnd && untilEnd < horizon ? untilEnd : horizon;
  const count = Math.min(limit, parts.COUNT ? Math.max(1, Number.parseInt(parts.COUNT, 10) || 1) : limit);
  const days = frequency === 'WEEKLY' && parts.BYDAY ? parts.BYDAY.split(',').map(code => WEEKDAYS.indexOf(code.slice(-2))).filter(index => index >= 0) : [];
  const result: Date[] = [];
  const add = (date: Date) => { if (date >= start && date <= end && result.length < count) result.push(date); };
  if (days.length) {
    // Weeks start on Monday, like the agenda.
    const monday = new Date(start); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    for (let week = 0; result.length < count; week += interval) {
      const first = new Date(monday); first.setDate(first.getDate() + week * 7);
      if (first > end) break;
      for (const offset of [...new Set(days.map(day => (day + 6) % 7))].sort((a, b) => a - b)) { const date = new Date(first); date.setDate(date.getDate() + offset); add(date); }
    }
    return result.length ? result : [start];
  }
  for (let step = 0; result.length < count && step < 4000; step++) {
    const date = new Date(start);
    if (frequency === 'DAILY') date.setDate(date.getDate() + step * interval);
    else if (frequency === 'WEEKLY') date.setDate(date.getDate() + step * interval * 7);
    else if (frequency === 'MONTHLY') { date.setDate(1); date.setMonth(start.getMonth() + step * interval); date.setDate(start.getDate()); if (date.getDate() !== start.getDate()) { if (date > end) break; continue; } }
    else { date.setFullYear(start.getFullYear() + step * interval); if (date.getMonth() !== start.getMonth()) { if (date > end) break; continue; } }
    if (date > end) break;
    add(date);
  }
  return result.length ? result : [start];
}

export function parseIcs(text: string, newSeries: () => string, limit = 2000): ImportedEvent[] {
  const lines = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const events: ImportedEvent[] = [];
  let current: Record<string, Property[]> | null = null, nested = 0;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const upper = line.toUpperCase();
    if (upper === 'BEGIN:VEVENT') { current = {}; nested = 0; continue; }
    if (!current) continue;
    // Alarms and other blocks inside an event carry their own properties: skip them.
    if (upper.startsWith('BEGIN:')) { nested++; continue; }
    if (upper.startsWith('END:') && upper !== 'END:VEVENT') { nested = Math.max(0, nested - 1); continue; }
    if (upper !== 'END:VEVENT') {
      if (nested) continue;
      const colon = line.search(/:(?=(?:[^"]*"[^"]*")*[^"]*$)/);
      if (colon < 0) continue;
      const [name, ...params] = line.slice(0, colon).split(';');
      (current[name.toUpperCase()] ??= []).push({ value: line.slice(colon + 1), params: Object.fromEntries(params.map(param => { const [key, value = ''] = param.split('='); return [key.toUpperCase(), value]; })) });
      continue;
    }
    const event = current; current = null;
    const first = (name: string) => event[name]?.[0];
    const start = readMoment(first('DTSTART'));
    if (!start || first('STATUS')?.value.trim().toUpperCase() === 'CANCELLED') continue;
    const finish = readMoment(first('DTEND'));
    let minutes = finish ? Math.round((finish.at.getTime() - start.at.getTime()) / 60_000) : readDuration(first('DURATION')?.value);
    if (minutes <= 0) minutes = start.allDay ? 1440 : 60;
    const title = unescapeText(first('SUMMARY')?.value || '').slice(0, 160) || 'Sans titre', location = unescapeText(first('LOCATION')?.value || '').slice(0, 300);
    const excluded = new Set((event.EXDATE || []).flatMap(property => property.value.split(',')).map(value => readMoment({ params: {}, value })).filter(moment => !!moment).map(moment => dayKey(moment.at)));
    const rule = first('RRULE')?.value;
    const starts = rule ? occurrences(start.at, rule, 366) : [start.at];
    const series = starts.length > 1 || (start.allDay && minutes > 1440) ? newSeries() : '';
    for (const at of starts) {
      if (excluded.has(dayKey(at))) continue;
      if (start.allDay) {
        // One entry per day, up to a month, since an agenda event lasts a day at most.
        for (let day = 0; day < Math.min(31, Math.max(1, Math.round(minutes / 1440))) && events.length < limit; day++) { const date = new Date(at); date.setDate(date.getDate() + day); events.push({ title, date: dayKey(date), time: '00:00', duration: 1440, location, series }); }
      } else if (events.length < limit) events.push({ title, date: dayKey(at), time: `${pad(at.getHours())}:${pad(at.getMinutes())}`, duration: Math.max(5, Math.min(1440, Math.round(minutes))), location, series });
    }
    if (events.length >= limit) break;
  }
  return events;
}

export type Repeat = 'daily' | 'weekly' | 'biweekly' | 'monthly';
export const repeatLabels: Record<Repeat, string> = { weekly: 'Chaque semaine', biweekly: 'Toutes les 2 semaines', daily: 'Chaque jour', monthly: 'Chaque mois' };
/** Dates (YYYY-MM-DD) of a repeated event from `start` to `until` included; empty when the range is invalid or longer than a year. */
export function repeatDates(start: string, until: string, repeat: Repeat): string[] {
  const from = new Date(`${start}T12:00:00`), to = new Date(`${until}T12:00:00`), limit = new Date(from);
  limit.setDate(limit.getDate() + 366);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to < from || to > limit) return [];
  const result: string[] = [];
  for (let step = 0; step < 400; step++) {
    const date = new Date(from);
    if (repeat === 'monthly') { date.setDate(1); date.setMonth(from.getMonth() + step); date.setDate(from.getDate()); if (date.getDate() !== from.getDate()) { if (date > to) break; continue; } }
    else date.setDate(date.getDate() + step * (repeat === 'daily' ? 1 : repeat === 'weekly' ? 7 : 14));
    if (date > to) break;
    result.push(dayKey(date));
  }
  return result;
}
