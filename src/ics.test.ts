import { describe, expect, it } from 'vitest';
import { parseIcs, repeatDates } from './ics';

// <FOLD> marks a folded line: a line break followed by one space, as calendars write long values.
const wrap = (body: string) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${body.trim().split('\n').map(line => line.trim()).join('\r\n').replaceAll('<FOLD>', '\r\n ')}\r\nEND:VCALENDAR\r\n`;
let counter = 0;
const series = () => `s${++counter}`;

describe('iCalendar import', () => {
  it('reads floating, zoned and all-day events with folded and escaped text', () => {
    const events = parseIcs(wrap(`
      BEGIN:VEVENT
      SUMMARY:Cours de C\\, partie 1
      LOCATION:Salle 101\\; bâtiment <FOLD>A
      DTSTART:20270201T103000
      DTEND:20270201T120000
      END:VEVENT
      BEGIN:VEVENT
      SUMMARY:Atelier
      DTSTART;TZID=Europe/Paris:20270202T140000
      DURATION:PT1H30M
      BEGIN:VALARM
      TRIGGER:-PT15M
      SUMMARY:Rappel
      END:VALARM
      END:VEVENT
      BEGIN:VEVENT
      SUMMARY:Rendu
      DTSTART;VALUE=DATE:20270205
      DTEND;VALUE=DATE:20270206
      END:VEVENT
      BEGIN:VEVENT
      SUMMARY:Annulé
      STATUS:CANCELLED
      DTSTART:20270207T090000
      END:VEVENT`), series);
    expect(events).toEqual([
      { title: 'Cours de C, partie 1', date: '2027-02-01', time: '10:30', duration: 90, location: 'Salle 101; bâtiment A', series: '' },
      { title: 'Atelier', date: '2027-02-02', time: '14:00', duration: 90, location: '', series: '' },
      { title: 'Rendu', date: '2027-02-05', time: '00:00', duration: 1440, location: '', series: '' },
    ]);
  });
  it('converts UTC times to the local clock', () => {
    const [event] = parseIcs(wrap('BEGIN:VEVENT\nSUMMARY:Live\nDTSTART:20270201T093000Z\nDTEND:20270201T103000Z\nEND:VEVENT'), series);
    const local = new Date(Date.UTC(2027, 1, 1, 9, 30));
    expect(event.time).toBe(`${String(local.getHours()).padStart(2, '0')}:${String(local.getMinutes()).padStart(2, '0')}`);
    expect(event.duration).toBe(60);
  });
  it('expands recurrences, honours COUNT, UNTIL, BYDAY and EXDATE, and links them as a series', () => {
    const weekly = parseIcs(wrap('BEGIN:VEVENT\nSUMMARY:TD\nDTSTART:20270201T100000\nDTEND:20270201T110000\nRRULE:FREQ=WEEKLY;COUNT=4\nEXDATE:20270215T100000\nEND:VEVENT'), series);
    expect(weekly.map(event => event.date)).toEqual(['2027-02-01', '2027-02-08', '2027-02-22']);
    expect(new Set(weekly.map(event => event.series)).size).toBe(1);
    expect(weekly[0].series).not.toBe('');
    const days = parseIcs(wrap('BEGIN:VEVENT\nSUMMARY:Sport\nDTSTART:20270201T180000\nRRULE:FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20270212T235900\nEND:VEVENT'), series);
    expect(days.map(event => event.date)).toEqual(['2027-02-01', '2027-02-03', '2027-02-08', '2027-02-10']);
    const daily = parseIcs(wrap('BEGIN:VEVENT\nSUMMARY:Quotidien\nDTSTART:20270201T080000\nRRULE:FREQ=DAILY;INTERVAL=2;COUNT=3\nEND:VEVENT'), series);
    expect(daily.map(event => event.date)).toEqual(['2027-02-01', '2027-02-03', '2027-02-05']);
    const endless = parseIcs(wrap('BEGIN:VEVENT\nSUMMARY:Sans fin\nDTSTART:20270201T080000\nRRULE:FREQ=DAILY\nEND:VEVENT'), series);
    expect(endless.length).toBe(366);
  });
  it('ignores what is not an event and never exceeds the limit', () => {
    expect(parseIcs('pas un calendrier', series)).toEqual([]);
    expect(parseIcs(wrap('BEGIN:VEVENT\nSUMMARY:Sans date\nEND:VEVENT\nBEGIN:VTODO\nSUMMARY:Tâche\nDTSTART:20270201T100000\nEND:VTODO'), series)).toEqual([]);
    expect(parseIcs(wrap('BEGIN:VEVENT\nSUMMARY:Beaucoup\nDTSTART:20270201T080000\nRRULE:FREQ=DAILY\nEND:VEVENT'), series, 10).length).toBe(10);
  });
});

describe('repeated events', () => {
  it('lists the dates of each frequency', () => {
    expect(repeatDates('2027-02-01', '2027-02-22', 'weekly')).toEqual(['2027-02-01', '2027-02-08', '2027-02-15', '2027-02-22']);
    expect(repeatDates('2027-02-01', '2027-03-01', 'biweekly')).toEqual(['2027-02-01', '2027-02-15', '2027-03-01']);
    expect(repeatDates('2027-02-27', '2027-03-02', 'daily')).toEqual(['2027-02-27', '2027-02-28', '2027-03-01', '2027-03-02']);
    expect(repeatDates('2027-01-31', '2027-05-31', 'monthly')).toEqual(['2027-01-31', '2027-03-31', '2027-05-31']);
  });
  it('refuses reversed ranges and ranges longer than a year', () => {
    expect(repeatDates('2027-02-01', '2027-01-01', 'weekly')).toEqual([]);
    expect(repeatDates('2027-02-01', '2029-02-01', 'weekly')).toEqual([]);
    expect(repeatDates('2027-02-01', '2027-02-01', 'weekly')).toEqual(['2027-02-01']);
  });
});
