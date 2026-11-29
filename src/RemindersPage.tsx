// The Rappels page: reminders announced on the computer at their time, and checklists to tick (written here or by an agent).
import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { AlarmClock, BellOff, BellPlus, BellRing, Bot, Check, FolderGit2, ListChecks, Pencil, Plus, Trash2, X, Search, ChevronDown } from 'lucide-react';
import { ChecklistProgress, ChecklistSteps, checklistProgress, patchChecklist } from './Checklist';
import { DatePicker } from './DatePicker';
import { checklistSchema, describeMoment, localDate, momentOf, now, reminderSchema, uid } from './model';
import type { Checklist, Reminder } from './model';
import { useStore } from './store';
import { Button, Empty, Field, IconButton, Modal, Select, useContextMenu } from './ui';

const clockTime = (date: Date) => `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
/** The next full hour, as a day and a time: what a new reminder is set to before anything is chosen. */
function nextHour(from = new Date()) { const next = new Date(from); next.setHours(next.getHours() + 1, 0, 0, 0); return { date: localDate(next), time: clockTime(next) }; }
const validTime = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

/** Day, time and project of a reminder or of a checklist's reminder. With `optional`, the day can be cleared: no reminder then. */
function WhenFields({ date, time, onDate, onTime, optional = false }: { date: string; time: string; onDate: (value: string) => void; onTime: (value: string) => void; optional?: boolean }) {
  return <div className="reminder-when"><Field label="Jour"><DatePicker label="Jour du rappel" value={date} onChange={onDate} required={!optional} /></Field><Field label="Heure"><input type="time" className="input" value={time} onChange={event => onTime(event.target.value)} disabled={optional && !date} /></Field></div>;
}
function ReminderDialog({ reminder, onClose }: { reminder: Reminder; onClose: () => void }) {
  const { data, update, toast } = useStore(), [draft, setDraft] = useState({ title: reminder.title, date: reminder.at.slice(0, 10), time: reminder.at.slice(11), projectId: data.projects.some(item => item.id === reminder.projectId) ? reminder.projectId : '', note: reminder.note });
  const save = (event: FormEvent) => {
    event.preventDefault();
    const at = `${draft.date}T${draft.time}`, parsed = reminderSchema.safeParse({ ...reminder, title: draft.title.trim(), at, projectId: draft.projectId, note: draft.note.trim(), notified: at === reminder.at ? reminder.notified : false });
    if (!parsed.success) { toast(draft.title.trim() ? 'Indique un jour et une heure valides' : 'Donne un titre au rappel', true); return; }
    update(prev => ({ ...prev, reminders: prev.reminders.map(item => item.id === reminder.id ? parsed.data : item) }));
    onClose();
  };
  return <Modal title="Modifier le rappel" icon={<BellRing size={16} />} onClose={onClose}><form className="form-grid" onSubmit={save}>
    <Field label="Me rappeler de"><input className="input" autoFocus required maxLength={160} value={draft.title} onChange={event => setDraft(value => ({ ...value, title: event.target.value }))} /></Field>
    <WhenFields date={draft.date} time={draft.time} onDate={date => setDraft(value => ({ ...value, date }))} onTime={time => setDraft(value => ({ ...value, time }))} />
    <Field label="Projet"><Select label="Projet du rappel" value={draft.projectId} onChange={projectId => setDraft(value => ({ ...value, projectId }))} options={[{ value: '', label: 'Aucun projet' }, ...data.projects.map(item => ({ value: item.id, label: item.name }))]} /></Field>
    <Field label="Détail" hint="Facultatif : affiché dans la notification"><input className="input" maxLength={300} value={draft.note} onChange={event => setDraft(value => ({ ...value, note: event.target.value }))} /></Field>
    <div className="form-actions"><Button onClick={onClose}>Annuler</Button><Button variant="primary" type="submit">Enregistrer</Button></div>
  </form></Modal>;
}
function ChecklistDialog({ list, onClose }: { list: Checklist; onClose: () => void }) {
  const { data, update } = useStore(), [draft, setDraft] = useState({ date: list.remindAt.slice(0, 10), time: list.remindAt.slice(11) || '09:00', projectId: data.projects.some(item => item.id === list.projectId) ? list.projectId : '' });
  const save = (event: FormEvent) => {
    event.preventDefault();
    const remindAt = draft.date && validTime(draft.time) ? `${draft.date}T${draft.time}` : '';
    patchChecklist(update, list.id, item => ({ ...item, projectId: draft.projectId, remindAt, notified: remindAt === item.remindAt ? item.notified : false }));
    onClose();
  };
  return <Modal title="Rappel et projet" icon={<ListChecks size={16} />} onClose={onClose}><form className="form-grid" onSubmit={save}>
    <p className="muted reminder-dialog-hint">Si la checklist « {list.title} » n’est pas terminée à ce moment-là, une notification te le rappelle.</p>
    <WhenFields optional date={draft.date} time={draft.time} onDate={date => setDraft(value => ({ ...value, date }))} onTime={time => setDraft(value => ({ ...value, time }))} />
    <Field label="Projet"><Select label="Projet de la checklist" value={draft.projectId} onChange={projectId => setDraft(value => ({ ...value, projectId }))} options={[{ value: '', label: 'Aucun projet' }, ...data.projects.map(item => ({ value: item.id, label: item.name }))]} /></Field>
    <div className="form-actions"><Button onClick={onClose}>Annuler</Button><Button variant="primary" type="submit">Enregistrer</Button></div>
  </form></Modal>;
}

function ReminderRow({ reminder, clock, onEdit }: { reminder: Reminder; clock: Date; onEdit: () => void }) {
  const menu = useContextMenu();
  const { data, update, toast } = useStore(), late = !reminder.done && reminder.at < momentOf(clock), project = data.projects.find(item => item.id === reminder.projectId);
  const patch = (change: (item: Reminder) => Reminder) => update(prev => ({ ...prev, reminders: prev.reminders.map(item => item.id === reminder.id ? change(item) : item) }));
  const remove = () => { update(prev => ({ ...prev, reminders: prev.reminders.filter(item => item.id !== reminder.id) })); toast('Rappel supprimé', false, { label: 'Annuler', run: () => update(prev => prev.reminders.some(item => item.id === reminder.id) || prev.reminders.length >= 2000 ? prev : { ...prev, reminders: [...prev.reminders, reminder] }) }); };
  const postpone = (minutes = 60) => { const date = new Date(); if(minutes===-1){date.setDate(date.getDate()+1);date.setHours(9,0,0,0);}else date.setMinutes(date.getMinutes()+minutes); const at=momentOf(date);patch(item => ({ ...item, at, notified: false })); toast(`Rappel reporté ${describeMoment(at)}`, false, {label:'Annuler',run:()=>patch(item=>item.at===at?{...item,at:reminder.at,notified:reminder.notified}:item)}); };
  return <li className={`reminder-row ${late ? 'is-late' : ''} ${reminder.done ? 'is-done' : ''}`}>
    <button type="button" className="reminder-check" role="checkbox" aria-checked={reminder.done} aria-label={reminder.done ? `Remettre « ${reminder.title} » à faire` : `Marquer « ${reminder.title} » comme fait`} onClick={() => patch(item => ({ ...item, done: !item.done }))}><Check size={13} strokeWidth={3} /></button>
    <div className="reminder-body"><strong>{reminder.title}</strong>
      <small><span className="reminder-time">{reminder.done ? <Check size={11} /> : <BellRing size={11} />}{describeMoment(reminder.at, clock)}</span>{late && <em>en retard</em>}{!late && !reminder.done && reminder.notified && <em className="is-soft">notifié</em>}{project && <span className="reminder-project"><FolderGit2 size={11} />{project.name}</span>}{reminder.note && <span className="reminder-note">{reminder.note}</span>}</small></div>
    <span className="reminder-actions">{!reminder.done && <><IconButton label="Reporter d’une heure" onClick={()=>postpone()}><AlarmClock size={15} /></IconButton><IconButton label={`Autres reports pour ${reminder.title}`} onClick={event=>menu.open(event,[{label:'Dans 15 minutes',onSelect:()=>postpone(15)},{label:'Dans 1 heure',onSelect:()=>postpone()},{label:'Demain à 09:00',onSelect:()=>postpone(-1)}])}><ChevronDown size={13}/></IconButton></>}<IconButton label={`Modifier le rappel ${reminder.title}`} onClick={onEdit}><Pencil size={14} /></IconButton><IconButton label={`Supprimer le rappel ${reminder.title}`} onClick={remove}><Trash2 size={14} /></IconButton></span>{menu.menu}
  </li>;
}

function ChecklistCard({ list, fresh, onSettings }: { list: Checklist; fresh: boolean; onSettings: () => void }) {
  const { data, update, toast } = useStore(), [title, setTitle] = useState(list.title), [step, setStep] = useState(''), field = useRef<HTMLInputElement>(null);
  const progress = checklistProgress(list), project = data.projects.find(item => item.id === list.projectId);
  useEffect(() => { setTitle(list.title); }, [list.title]);
  useEffect(() => { if (fresh) { field.current?.focus(); field.current?.select(); } }, [fresh]);
  const rename = () => { const next = title.trim(); if (!next) { setTitle(list.title); return; } if (next !== list.title) patchChecklist(update, list.id, item => ({ ...item, title: next.slice(0, 160) })); };
  const add = (event: FormEvent) => { event.preventDefault(); const text = step.trim().slice(0, 300); if (!text) return; if (list.items.length >= 100) { toast('Une checklist contient 100 étapes au plus', true); return; } patchChecklist(update, list.id, item => ({ ...item, items: [...item.items, { id: uid(), text, done: false }] })); setStep(''); };
  const remove = () => { update(prev => ({ ...prev, checklists: prev.checklists.filter(item => item.id !== list.id) })); toast('Checklist supprimée', false, { label: 'Annuler', run: () => update(prev => prev.checklists.some(item => item.id === list.id) || prev.checklists.length >= 500 ? prev : { ...prev, checklists: [list, ...prev.checklists] }) }); };
  return <article className={`checklist-card ${progress.complete ? 'is-complete' : ''}`} aria-label={`Checklist : ${list.title}`}>
    <header><input ref={field} className="checklist-title" aria-label="Titre de la checklist" maxLength={160} value={title} onChange={event => setTitle(event.target.value)} onBlur={rename} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { setTitle(list.title); event.currentTarget.blur(); } }} />
      <ChecklistProgress done={progress.done} total={progress.total} /><IconButton label={`Supprimer la checklist ${list.title}`} onClick={remove}><Trash2 size={14} /></IconButton></header>
    <div className="checklist-meta">
      {progress.complete && <span className="checklist-tag is-done"><Check size={11} />Terminée</span>}
      {list.source === 'agent' && <span className="checklist-tag"><Bot size={11} />Proposée par un agent</span>}
      {project && <span className="checklist-tag"><FolderGit2 size={11} />{project.name}</span>}
      <button type="button" className={`checklist-tag is-button ${list.remindAt ? 'is-set' : ''}`} onClick={onSettings}>{list.remindAt ? <><BellRing size={11} />Rappel {describeMoment(list.remindAt)}</> : <><BellPlus size={11} />Rappel, projet</>}</button>
    </div>
    <ChecklistSteps list={list} extra={item => <button type="button" className="checklist-remove" aria-label={`Retirer l’étape ${item.text}`} title="Retirer l’étape" onClick={() => patchChecklist(update, list.id, current => ({ ...current, items: current.items.filter(other => other.id !== item.id) }))}><X size={13} /></button>} />
    <form className="checklist-add" onSubmit={add}><Plus size={14} /><input aria-label={`Ajouter une étape à ${list.title}`} placeholder="Ajouter une étape" maxLength={300} value={step} onChange={event => setStep(event.target.value)} /><button type="submit" disabled={!step.trim()} aria-label={`Ajouter l’étape à ${list.title}`}>Ajouter</button></form>
  </article>;
}

export function Reminders() {
  const { data, update, toast } = useStore();
  const [clock, setClock] = useState(() => new Date()), [draft, setDraft] = useState(() => ({ title: '', projectId: '', ...nextHour() })), [editing, setEditing] = useState<string | null>(null), [settings, setSettings] = useState<string | null>(null), [fresh, setFresh] = useState('');
  const [query,setQuery]=useState(''),[projectFilter,setProjectFilter]=useState(''),[filter,setFilter]=useState('all'),[listFilter,setListFilter]=useState('all');
  const needle=query.trim().toLocaleLowerCase('fr');
  const matches=(text:string,projectId:string)=>(!projectFilter||projectId===projectFilter)&&(!needle||`${text} ${data.projects.find(project=>project.id===projectId)?.name||''}`.toLocaleLowerCase('fr').includes(needle));
  const titleField = useRef<HTMLInputElement>(null);
  // Groups move with the time: what was coming becomes late.
  useEffect(() => { const interval = setInterval(() => setClock(new Date()), 20_000); return () => clearInterval(interval); }, []);
  const groups = useMemo(() => {
    const moment = momentOf(clock), today = localDate(clock), found=data.reminders.filter(item=>matches(`${item.title} ${item.note}`,item.projectId)),open = found.filter(item => !item.done).sort((a, b) => a.at.localeCompare(b.at));
    return { late: open.filter(item => item.at < moment), today: open.filter(item => item.at >= moment && item.at.slice(0, 10) === today), later: open.filter(item => item.at >= moment && item.at.slice(0, 10) > today), done: found.filter(item => item.done).sort((a, b) => b.at.localeCompare(a.at)) };
  }, [data.reminders,data.projects, clock,needle,projectFilter]);
  const lists = useMemo(() => data.checklists.filter(list=>matches(`${list.title} ${list.items.map(item=>item.text).join(' ')}`,list.projectId)&&(listFilter==='all'||checklistProgress(list).complete===(listFilter==='done'))).sort((a, b) => Number(checklistProgress(a).complete) - Number(checklistProgress(b).complete)), [data.checklists,data.projects,needle,projectFilter,listFilter]);
  const add = (event: FormEvent) => {
    event.preventDefault();
    const title = draft.title.trim();
    if (!title) { titleField.current?.focus(); return; }
    if (data.reminders.length >= 2000) { toast('Supprime d’anciens rappels avant d’en ajouter', true); return; }
    const parsed = reminderSchema.safeParse({ id: uid(), title, at: `${draft.date}T${draft.time}`, note: '', projectId: draft.projectId, done: false, notified: false, createdAt: now() });
    if (!parsed.success) { toast('Choisis un jour et une heure pour le rappel', true); return; }
    if (parsed.data.at <= momentOf(new Date())) { toast('Ce moment est déjà passé : choisis une heure à venir', true); return; }
    update(prev => ({ ...prev, reminders: [...prev.reminders, parsed.data] }));
    toast(`Rappel programmé ${describeMoment(parsed.data.at)}`);
    setDraft(value => ({ ...value, title: '' })); titleField.current?.focus();
  };
  const preset = (date: Date) => setDraft(value => ({ ...value, date: localDate(date), time: clockTime(date) }));
  const presets = useMemo(() => { const hour = new Date(clock.getTime() + 3_600_000), evening = new Date(clock); evening.setHours(18, 0, 0, 0); const morning = new Date(clock); morning.setDate(morning.getDate() + 1); morning.setHours(9, 0, 0, 0); return [{ label: 'Dans 1 h', date: hour }, ...(evening > hour ? [{ label: 'Ce soir, 18:00', date: evening }] : []), { label: 'Demain, 9:00', date: morning }]; }, [clock]);
  const newList = () => {
    if (data.checklists.length >= 500) { toast('Supprime d’anciennes checklists avant d’en ajouter', true); return; }
    const list = checklistSchema.parse({ id: uid(), title: 'Nouvelle checklist', items: [], projectId: '', remindAt: '', notified: false, createdAt: now(), source: 'manual' });
    update(prev => ({ ...prev, checklists: [list, ...prev.checklists] })); setFresh(list.id);setQuery('');setProjectFilter('');setListFilter('all');
  };
  const group = (title: string, items: Reminder[], tone = '') => items.length > 0 && <section className={`reminder-group ${tone}`} aria-label={title}><h3>{title}<small>{items.length}</small></h3><ul>{items.map(item => <ReminderRow key={item.id} reminder={item} clock={clock} onEdit={() => setEditing(item.id)} />)}</ul></section>;
  const edited = data.reminders.find(item => item.id === editing), tuned = data.checklists.find(item => item.id === settings), pending = groups.late.length + groups.today.length + groups.later.length;
  return <div className="reminders-page"><div className="page-head"><div><h1>Rappels</h1><p className="reminders-lead">Une notification s’affiche sur ton PC à l’heure dite, tant qu’EpiDesk est ouvert.</p></div><div className="row"><Button onClick={newList}><ListChecks size={16} />Nouvelle checklist</Button><Button variant="primary" onClick={() => titleField.current?.focus()}><Plus size={16} />Nouveau rappel</Button></div></div>
    {!data.settings.notifications && <div className="reminders-banner" role="status"><BellOff size={16} /><span>Les notifications du bureau sont désactivées : les rappels ne s’affichent que dans EpiDesk.</span><Button onClick={() => update(prev => ({ ...prev, settings: { ...prev.settings, notifications: true } }))}>Activer</Button></div>}
    <div className="reminders-toolbar"><label className="reminders-search"><Search size={16}/><input aria-label="Rechercher dans les rappels et checklists" placeholder="Rechercher un rappel, une tâche…" value={query} onChange={event=>setQuery(event.target.value)}/>{query&&<button type="button" aria-label="Effacer la recherche" onClick={()=>setQuery('')}><X size={14}/></button>}</label>{data.projects.length>0&&<Select label="Filtrer les rappels et checklists par projet" value={projectFilter} onChange={setProjectFilter} options={[{value:'',label:'Tous les projets'},...data.projects.map(project=>({value:project.id,label:project.name}))]}/>}</div>
    <div className="reminders-overview" role="group" aria-label="Filtrer les rappels">{[{id:'all',label:'En attente',count:pending},{id:'late',label:'En retard',count:groups.late.length},{id:'today',label:'Aujourd’hui',count:groups.today.length},{id:'later',label:'À venir',count:groups.later.length}].map(item=><button type="button" key={item.id} aria-pressed={filter===item.id} className={item.id==='late'&&item.count?'has-late':''} onClick={()=>setFilter(item.id)}><span>{item.label}</span><strong>{item.count}</strong></button>)}</div>
    <div className="reminders-grid">
      <section className="reminders-column" aria-label="Rappels">
        <form className="reminder-add" onSubmit={add}>
          <div className="reminder-add-main"><BellPlus size={17} /><input ref={titleField} aria-label="Nouveau rappel" placeholder="Me rappeler de… (finir le projet, rendre le TP)" maxLength={160} value={draft.title} onChange={event => setDraft(value => ({ ...value, title: event.target.value }))} /></div>
          <div className="reminder-add-options"><DatePicker label="Jour du rappel" value={draft.date} onChange={date => setDraft(value => ({ ...value, date: date || localDate() }))} required /><input type="time" className="input" aria-label="Heure du rappel" required value={draft.time} onChange={event => setDraft(value => ({ ...value, time: event.target.value }))} />
            {data.projects.length > 0 && <Select label="Projet du rappel" className="reminder-add-project" value={draft.projectId} onChange={projectId => setDraft(value => ({ ...value, projectId }))} options={[{ value: '', label: 'Aucun projet' }, ...data.projects.map(item => ({ value: item.id, label: item.name }))]} />}
            <span className="spacer" /><Button variant="primary" type="submit" disabled={!draft.title.trim()}>Ajouter</Button></div>
          <div className="reminder-presets" role="group" aria-label="Moments rapides">{presets.map(item => <button type="button" key={item.label} className={draft.date === localDate(item.date) && draft.time === clockTime(item.date) ? 'active' : ''} onClick={() => preset(item.date)}>{item.label}</button>)}</div>
        </form>
        {(filter==='all'||filter==='late')&&group('En retard', groups.late, 'is-late')}{(filter==='all'||filter==='today')&&group('Aujourd’hui', groups.today)}{(filter==='all'||filter==='later')&&group('À venir', groups.later)}
        {!(filter==='all'?pending:groups[filter as 'late'|'today'|'later'].length) && <Empty icon={BellRing} title={needle||projectFilter?'Aucun rappel trouvé':filter==='all'?'Aucun rappel en attente':'Aucun rappel dans cette période'} detail={needle||projectFilter?'Essaie un autre mot ou un autre projet.':'Ajoute ce dont tu veux te souvenir et choisis le bon moment.'} />}
        {groups.done.length > 0 && <details className="reminder-done"><summary>Faits<small>{groups.done.length}</small></summary><ul>{groups.done.slice(0, 100).map(item => <ReminderRow key={item.id} reminder={item} clock={clock} onEdit={() => setEditing(item.id)} />)}</ul>
          <Button variant="ghost" onClick={() => { const removed = data.reminders.filter(item => item.done); update(prev => ({ ...prev, reminders: prev.reminders.filter(item => !item.done) })); toast('Rappels faits supprimés', false, { label: 'Annuler', run: () => update(prev => ({ ...prev, reminders: [...prev.reminders, ...removed.filter(item => !prev.reminders.some(other => other.id === item.id))].slice(0, 2000) })) }); }}><Trash2 size={14} />Vider les rappels faits</Button></details>}
      </section>
      <section className="reminders-column" aria-label="Checklists">
        <div className="reminders-column-head"><h2>Checklists</h2><small>{lists.length ? `${lists.filter(item => !checklistProgress(item).complete).length} en cours` : ''}</small><Select label="État des checklists" value={listFilter} onChange={setListFilter} options={[{value:'all',label:'Toutes'},{value:'open',label:'En cours'},{value:'done',label:'Terminées'}]}/></div>
        {lists.map(list => <ChecklistCard key={list.id} list={list} fresh={fresh === list.id} onSettings={() => setSettings(list.id)} />)}
        {!lists.length && <Empty icon={ListChecks} title={needle||projectFilter||listFilter!=='all'?'Aucune checklist trouvée':'Aucune checklist'} detail="Ajoute des étapes à cocher pour organiser ce que tu as à faire." action={<Button onClick={newList}><Plus size={15} />Nouvelle checklist</Button>} />}
      </section>
    </div>
    {edited && <ReminderDialog key={edited.id} reminder={edited} onClose={() => setEditing(null)} />}{tuned && <ChecklistDialog key={tuned.id} list={tuned} onClose={() => setSettings(null)} />}
  </div>;
}
