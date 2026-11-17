import { describe, expect, it } from 'vitest';
import { defaultBoard } from './model';
import type { Workspace } from './model';
import { dueNow, dueSoon, upcomingEvents } from './reminders';

const event = (id: string, date: string, time: string): Workspace['events'][number] => ({ id, title: id, date, time, duration: 60, kind: 'personal', location: '', color: '', series: '' });
const ticket = (title: string, due: string, status: string): Workspace['tickets'][number] => ({ id: title, title, description: '', projectId: '', status, priority: 'medium', due, createdAt: '', color: '', labels: [], order: 0, checklist: [], comments: [], attachments: [] });
const project = (name: string, due: string, status: 'idea' | 'active' | 'done'): Workspace['projects'][number] => ({ id: name, name, description: '', color: '#013AFB', icon: 'code', iconMode: 'auto', status, due, tags: [], repo: '', folder: '', createdAt: '' });

describe('reminders', () => {
  it('announces only the events of today that start within ten minutes', () => {
    const events = [event('passé', '2027-02-01', '09:00'), event('maintenant', '2027-02-01', '10:00'), event('bientôt', '2027-02-01', '10:10'), event('plus tard', '2027-02-01', '10:11'), event('demain', '2027-02-02', '10:05')];
    expect(upcomingEvents(events, '2027-02-01', 10 * 60).map(item => `${item.event.id}:${item.wait}`)).toEqual(['maintenant:0', 'bientôt:10']);
  });
  it('lists open deadlines of today and tomorrow, across a month change', () => {
    const data = { board: defaultBoard, tickets: [ticket('rendu', '2027-01-31', 'todo'), ticket('fini', '2027-01-31', 'done'), ticket('demain', '2027-02-01', 'doing'), ticket('loin', '2027-02-09', 'todo')], projects: [project('projet', '2027-02-01', 'active'), project('livré', '2027-01-31', 'done')] };
    const due = dueSoon(data, '2027-01-31');
    expect(due.today.map(item => item.title)).toEqual(['rendu']);
    expect(due.tomorrow.map(item => item.title)).toEqual(['demain', 'projet']);
  });
  it('announces a reminder once its time has come, and a checklist only while steps are left', () => {
    const reminder = (id: string, at: string, extra: Partial<Workspace['reminders'][number]> = {}): Workspace['reminders'][number] => ({ id, title: id, at, note: '', projectId: '', done: false, notified: false, createdAt: '', ...extra });
    const list = (id: string, remindAt: string, done: boolean[], notified = false): Workspace['checklists'][number] => ({ id, title: id, items: done.map((value, index) => ({ id: `${id}${index}`, text: 'x', done: value })), projectId: '', remindAt, notified, createdAt: '', source: 'manual' });
    const data = { reminders: [reminder('à l’heure', '2027-02-01T10:00'), reminder('manqué hier', '2027-01-31T18:00'), reminder('plus tard', '2027-02-01T10:01'), reminder('déjà dit', '2027-02-01T09:00', { notified: true }), reminder('fait', '2027-02-01T09:00', { done: true })],
      checklists: [list('en cours', '2027-02-01T09:30', [true, false]), list('finie', '2027-02-01T09:30', [true, true]), list('sans rappel', '', [false]), list('déjà dite', '2027-02-01T09:30', [false], true), list('demain', '2027-02-02T09:30', [false])] };
    const due = dueNow(data, '2027-02-01T10:00');
    expect(due.reminders.map(item => item.id)).toEqual(['à l’heure', 'manqué hier']);
    expect(due.checklists.map(item => item.id)).toEqual(['en cours']);
  });
});
