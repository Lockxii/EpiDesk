import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import { BarChart3, CalendarCheck, Check, CheckCircle2, Clock3, Crown, Flame, FolderGit2, GraduationCap, Hammer, Info, LockKeyhole, Medal, Mountain, Pencil, Plus, Rocket, Settings2, Sparkles, Target, Trash2, Trophy, UserRound, Zap } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { academicsSchema, uid,localDate,ticketDone } from './model';
import type { Workspace } from './model';
import { errorText, openLink } from './bridge';
import { AppMark } from './AppMark';
import { useStore } from './store';
import { Badge, Button, Confirm, Empty, Field, IconButton, Modal,ProjectIcon } from './ui';
import './progression.css';
import { focusExperience } from './focus-timing';

type Module = Workspace['academics']['modules'][number];
type Achievement = { name: string; description: string; icon: LucideIcon; current: number; goal: number; color: string };
const gradeFormat = (value: number) => value.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const integerFormat = (value: number) => value.toLocaleString('fr-FR', { maximumFractionDigits: 0 });
const levelTitles = ['Novice', 'Apprenti', 'Explorateur', 'Développeur', 'Confirmé', 'Expert', 'Maître', 'Légende'];
const nextDay = (value: string) => { const date = new Date(`${value}T12:00:00`); date.setDate(date.getDate() + 1); return localDate(date); };
const heatLevel = (minutes: number) => minutes === 0 ? 0 : minutes < 25 ? 1 : minutes < 60 ? 2 : minutes < 120 ? 3 : 4;

const hoursLabel = (minutes: number) => minutes >= 60 ? `${Math.floor(minutes / 60)} h ${String(Math.round(minutes % 60)).padStart(2, '0')}` : `${Math.round(minutes)} min`;
function appDays(data: Workspace) {
  const map = new Map<string, { name: string; seconds: number }[]>();
  for (const entry of data.activity.history) map.set(entry.day, entry.apps);
  if (data.activity.day && data.activity.apps.length) map.set(data.activity.day, data.activity.apps);
  return map;
}

function ActivityHeatmap({ data }: { data: Workspace }) {
  const tip = useRef<HTMLDivElement>(null), [hover, setHover] = useState<{ index: number; left: number; top: number; bottom: number } | null>(null);
  // The detail of a day sits above everything (the panel would cut it): over the day when there is room, under it otherwise, never past the window's edges.
  useLayoutEffect(() => {
    const node = tip.current;
    if (!node || !hover) return;
    if (typeof node.showPopover === 'function' && !node.matches(':popover-open')) node.showPopover();
    const width = node.offsetWidth, height = node.offsetHeight, above = hover.top - height - 10;
    node.style.left = `${Math.max(8, Math.min(hover.left - width / 2, innerWidth - width - 8))}px`;
    node.style.top = `${above >= 8 ? above : Math.max(8, Math.min(hover.bottom + 10, innerHeight - height - 8))}px`;
  }, [hover]);
  const perDay = useMemo(() => {
    const map = new Map<string, { minutes: number; count: number; projects: Map<string, number> }>();
    for (const session of data.sessions) { const key = localDate(new Date(session.at)); const day = map.get(key) || { minutes: 0, count: 0, projects: new Map() }; day.minutes += session.minutes; day.count++; day.projects.set(session.projectId, (day.projects.get(session.projectId) || 0) + session.minutes); map.set(key, day); }
    return map;
  }, [data.sessions]);
  const apps = useMemo(() => appDays(data), [data.activity]);
  const cells = useMemo(() => {
    const end = new Date(); end.setHours(12, 0, 0, 0); const start = new Date(end); start.setDate(start.getDate() - ((start.getDay() + 6) % 7) - 7 * 25);
    const list: { date: string; minutes: number; future: boolean }[] = [];
    for (const cursor = new Date(start); list.length < 182; cursor.setDate(cursor.getDate() + 1)) { const key = localDate(cursor); list.push({ date: key, minutes: perDay.get(key)?.minutes || 0, future: cursor > end }); }
    return list;
  }, [perDay]);
  const months = Array.from({ length: 26 }, (_, week) => { const first = cells[week * 7], previous = cells[(week - 1) * 7]; return !previous || first.date.slice(5, 7) !== previous.date.slice(5, 7) ? new Date(`${first.date}T12:00:00`).toLocaleDateString('fr-FR', { month: 'short' }) : ''; });
  const active = cells.filter(cell => cell.minutes > 0), total = active.reduce((sum, cell) => sum + cell.minutes, 0), best = active.reduce((top, cell) => cell.minutes > top.minutes ? cell : top, { date: '', minutes: 0, future: false });
  const hovered = hover ? cells[hover.index] : null, detail = hovered ? perDay.get(hovered.date) : undefined, dayApps = hovered ? [...(apps.get(hovered.date) || [])].sort((a, b) => b.seconds - a.seconds).slice(0, 3) : [];
  const projectName = (id: string) => data.projects.find(project => project.id === id)?.name || 'Session libre';
  const point = (target: EventTarget) => { const element = target as HTMLElement, index = element.dataset?.index; if (index === undefined) return; const rect = element.getBoundingClientRect(); setHover({ index: Number(index), left: rect.left + rect.width / 2, top: rect.top, bottom: rect.bottom }); };
  return <section className="panel progress-heatmap" aria-label="Activité de focus sur 26 semaines">
    <div className="progress-heatmap-head"><div><h2>Activité de focus</h2><span>26 dernières semaines · survole un jour pour le détail</span></div><div className="progress-heatmap-legend" aria-hidden="true"><span>Moins</span>{[0, 1, 2, 3, 4].map(level => <i key={level} className={`heat-${level}`} />)}<span>Plus</span></div></div>
    <div className="progress-heatmap-layout">
      <div className="progress-heatmap-body">
        <div className="progress-heatmap-days" aria-hidden="true"><span>Lun</span><span /><span>Mer</span><span /><span>Ven</span><span /><span>Dim</span></div>
        <div className="progress-heatmap-scroll" onScroll={() => setHover(null)}><div className="progress-heatmap-months" aria-hidden="true">{months.map((label, index) => <span key={index}>{label}</span>)}</div>
          <div className="progress-heatmap-grid" role="img" aria-label={`${active.length} jours actifs, ${hoursLabel(total)} de focus`} onPointerOver={event => point(event.target)} onPointerLeave={() => setHover(null)}>{cells.map((cell, index) => <i key={cell.date} data-index={index} className={`heat-${cell.future ? 'future' : heatLevel(cell.minutes)} ${hover?.index === index ? 'is-hover' : ''}`} />)}</div>
        </div>
        {hovered && !hovered.future && hover && <div ref={tip} popover="manual" className="heat-tooltip" role="tooltip">
          <strong>{new Date(`${hovered.date}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}</strong>
          <span className="heat-tooltip-total">{detail ? `${hoursLabel(detail.minutes)} de focus · ${detail.count} session${detail.count > 1 ? 's' : ''}` : 'Aucune session'}</span>
          {detail && <ul>{[...detail.projects].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id, minutes]) => <li key={id || 'free'}><span>{projectName(id)}</span><b>{hoursLabel(minutes)}</b></li>)}</ul>}
          {!!dayApps.length && <><small>Applications</small><ul>{dayApps.map(app => <li key={app.name}><span>{app.name}</span><b>{hoursLabel(app.seconds / 60)}</b></li>)}</ul></>}
        </div>}
      </div>
      <div className="progress-heatmap-stats">
        <div><span>Jours actifs</span><strong>{active.length}</strong></div>
        <div><span>Total</span><strong>{hoursLabel(total)}</strong></div>
        <div><span>Moyenne / jour actif</span><strong>{active.length ? hoursLabel(total / active.length) : '—'}</strong></div>
        <div><span>Record</span><strong>{best.minutes ? hoursLabel(best.minutes) : '—'}</strong>{best.minutes > 0 && <small>{new Date(`${best.date}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}</small>}</div>
      </div>
    </div>
  </section>;
}

function AppUsage({ data, onEnable }: { data: Workspace; onEnable: () => void }) {
  const [days, setDays] = useState<1 | 7 | 30 | 90>(7);
  const totals = useMemo(() => {
    const since = new Date(); since.setDate(since.getDate() - days + 1); const first = localDate(since), map = new Map<string, number>();
    for (const [day, list] of appDays(data)) if (day >= first) for (const app of list) map.set(app.name, (map.get(app.name) || 0) + app.seconds);
    return [...map].map(([name, seconds]) => ({ name, seconds })).sort((a, b) => b.seconds - a.seconds);
  }, [data.activity, days]);
  const sum = totals.reduce((total, app) => total + app.seconds, 0), top = totals[0]?.seconds || 1;
  return <section className="panel progress-apps" aria-label="Applications utilisées">
    <div className="progress-apps-head"><div><h2>Applications utilisées</h2><span>{sum ? `${hoursLabel(sum / 60)} suivies` : 'Nom de l’application et durée, sur cet appareil'}</span></div><div className="segmented" role="radiogroup" aria-label="Période">{([[1, 'Jour'], [7, '7 j'], [30, '30 j'], [90, '90 j']] as const).map(([value, label]) => <button key={value} type="button" role="radio" aria-checked={days === value} className={days === value ? 'active' : ''} onClick={() => setDays(value)}>{label}</button>)}</div></div>
    {totals.length ? <div className="progress-apps-list">{totals.slice(0, 10).map((app, index) => <div className="progress-app" key={app.name}><AppMark name={app.name} index={index} /><span className="progress-app-name">{app.name}</span><span className="progress-app-bar"><b style={{ width: `${Math.max(2, app.seconds / top * 100)}%` }} /></span><span className="progress-app-share">{Math.round(app.seconds / sum * 100)} %</span><strong>{hoursLabel(app.seconds / 60)}</strong></div>)}</div>
      : <div className="progress-apps-empty"><p>{data.activity.enabled ? 'Aucune application suivie sur cette période. Le suivi enregistre l’application active pendant tes sessions, ou en permanence si tu l’actives dans Paramètres.' : 'Le suivi des applications est désactivé. Il fonctionne dans l’application de bureau (Windows, Linux X11).'}</p>{!data.activity.enabled && <Button onClick={onEnable}>Ouvrir Focus pour l’activer</Button>}</div>}
  </section>;
}

function ModuleEditor({ initial, onClose }: { initial?: Module; onClose: () => void }) {
  const { data, update, toast } = useStore();
  const [title, setTitle] = useState(initial?.title ?? ''), [credits, setCredits] = useState(String(initial?.credits ?? 5)), [grade, setGrade] = useState(initial?.grade == null ? '' : String(initial.grade));
  const [error, setError] = useState('');
  function save(e: FormEvent) {
    e.preventDefault();
    try {
      if (!initial && data.academics.modules.length >= 500) throw new Error('Limite de 500 modules atteinte.');
      const value = academicsSchema.shape.modules.element.parse({ id: initial?.id ?? uid(), title: title.trim(), credits: Number(credits), grade: grade.trim() === '' ? null : Number(grade) });
      update(prev => ({ ...prev, academics: { ...prev.academics, modules: initial ? prev.academics.modules.map(module => module.id === initial.id ? value : module) : [...prev.academics.modules, value] } }));
      toast(initial ? 'Module mis à jour' : 'Module ajouté'); onClose();
    } catch { setError('Vérifie le nom, les crédits (1–60) et la note (0–4).'); }
  }
  return <Modal title={initial ? 'Modifier le module' : 'Nouveau module'} onClose={onClose}><form className="progress-module-form" onSubmit={save}>
    <Field label="Module"><input className="input" value={title} onChange={e => setTitle(e.target.value)} required maxLength={120} placeholder="Ex. Programmation C" autoFocus/></Field>
    <div className="form-grid"><Field label="Crédits ECTS"><input className="input" type="number" min="1" max="60" step="0.5" value={credits} onChange={e => setCredits(e.target.value)} required/></Field><Field label="Note / 4" hint="Laisse vide si elle est à venir."><input className="input" type="number" min="0" max="4" step="0.01" value={grade} onChange={e => setGrade(e.target.value)} placeholder="À venir"/></Field></div>
    {error && <p className="progress-error" role="alert">{error}</p>}
    <div className="form-actions"><Button variant="ghost" onClick={onClose}>Annuler</Button><Button type="submit" variant="primary">Enregistrer</Button></div>
  </form></Modal>;
}

function AcademicEditor({ onClose }: { onClose: () => void }) {
  const { data, update, toast } = useStore();
  const [semester, setSemester] = useState(data.academics.semester), [gpa, setGpa] = useState(data.academics.officialGpa == null ? '' : String(data.academics.officialGpa)), [error, setError] = useState('');
  function save(e: FormEvent) {
    e.preventDefault();
    try {
      const value = academicsSchema.parse({ ...data.academics, semester: semester.trim(), officialGpa: gpa.trim() === '' ? null : Number(gpa) });
      update(prev => ({ ...prev, academics: { ...prev.academics, semester: value.semester, officialGpa: value.officialGpa } }));
      toast('Suivi mis à jour'); onClose();
    } catch { setError('Le GPA doit être compris entre 0 et 4.'); }
  }
  return <Modal title="Mon suivi académique" onClose={onClose}><form className="progress-module-form" onSubmit={save}>
    <Field label="Semestre"><input className="input" value={semester} onChange={e => setSemester(e.target.value)} maxLength={60} required autoFocus/></Field>
    <Field label="GPA officiel / 4" hint="Recopie le GPA de ton relevé. Aucune synchronisation automatique."><input className="input" type="number" min="0" max="4" step="0.01" value={gpa} onChange={e => setGpa(e.target.value)} placeholder="Pas encore renseigné"/></Field>
    {error && <p className="progress-error" role="alert">{error}</p>}
    <div className="form-actions"><Button variant="ghost" onClick={onClose}>Annuler</Button><Button type="submit" variant="primary">Enregistrer</Button></div>
  </form></Modal>;
}

export function Progression({ openFocus }: { openFocus?: () => void }) {
  const { data, update, toast } = useStore();
  const [moduleEditor, setModuleEditor] = useState<Module | 'new' | null>(null), [academicEditor, setAcademicEditor] = useState(false), [removeModule, setRemoveModule] = useState<Module | null>(null);
  const [tab,setTab]=useState<'activity'|'academics'|'badges'>('activity'),[period,setPeriod]=useState<'week'|'month'|'all'>('week');
  const today=localDate();
  const {completedTickets,completedByProject}=useMemo(()=>{const completedByProject=new Map<string,number>();let completedTickets=0;for(const ticket of data.tickets){if(ticketDone(ticket,data)){completedTickets++;completedByProject.set(ticket.projectId,(completedByProject.get(ticket.projectId)||0)+1);}}return {completedTickets,completedByProject};},[data.tickets,data.board]);
  const {minutesByProject,periodMinutes}=useMemo(()=>{const periodStart=new Date();periodStart.setHours(0,0,0,0);if(period==='week')periodStart.setDate(periodStart.getDate()-((periodStart.getDay()+6)%7));if(period==='month')periodStart.setDate(1);const from=periodStart.toISOString();
    const minutesByProject=new Map<string,number>();let periodMinutes=0;for(const session of data.sessions){if(period!=='all'&&session.at<from)continue;minutesByProject.set(session.projectId,(minutesByProject.get(session.projectId)||0)+session.minutes);periodMinutes+=session.minutes;}return {minutesByProject,periodMinutes};},[data.sessions,period,today]);
  const ranked=useMemo(()=>data.projects.map(project=>({project,minutes:minutesByProject.get(project.id)||0,done:completedByProject.get(project.id)||0})).sort((a,b)=>b.minutes-a.minutes||b.done-a.done||a.project.name.localeCompare(b.project.name,'fr')).slice(0,10),[data.projects,minutesByProject,completedByProject]);
  const {bestStreak,streak,focusMinutes,longestSession}=useMemo(()=>{const focusDays=new Set<string>();let focusMinutes=0,longestSession=0;for(const session of data.sessions){focusDays.add(localDate(new Date(session.at)));focusMinutes+=session.minutes;if(session.minutes>longestSession)longestSession=session.minutes;}
    let bestStreak=0;{let run=0,previous='';for(const day of [...focusDays].sort()){run=previous&&nextDay(previous)===day?run+1:1;bestStreak=Math.max(bestStreak,run);previous=day;}}let streak=0;const cursor=new Date();if(!focusDays.has(localDate(cursor)))cursor.setDate(cursor.getDate()-1);while(focusDays.has(localDate(cursor))){streak++;cursor.setDate(cursor.getDate()-1);}return {bestStreak,streak,focusMinutes,longestSession};},[data.sessions,today]);
  const duration=(minutes:number)=>minutes>=60?`${Math.floor(minutes/60)} h ${Math.round(minutes%60)?String(Math.round(minutes%60)).padStart(2,'0'):''}`.trim():`${Math.round(minutes)} min`;

  const completedProjects = data.projects.filter(project => project.status === 'done').length;
  const origins = [{ name: 'Tickets', icon: CheckCircle2, value: completedTickets * 20, rule: '20 XP par ticket terminé' }, { name: 'Projets', icon: FolderGit2, value: completedProjects * 100, rule: '100 XP par projet terminé' }, { name: 'Focus', icon: Clock3, value: focusExperience(data.sessions), rule: '2 XP par minute + bonus de paliers' }, { name: 'Profil', icon: UserRound, value: data.profile.name.trim() ? 25 : 0, rule: '25 XP pour ton nom renseigné' }];
  const xp = origins.reduce((sum, item) => sum + item.value, 0), level = 1 + Math.floor(xp / 250), inLevel = xp % 250, levelPercent = inLevel / 250 * 100;
  const achievements: Achievement[] = [
    { name: 'Premier pas', description: 'Créer un projet', icon: Rocket, current: Math.min(data.projects.length, 1), goal: 1, color: '#8ea4ff' },
    { name: 'Ça, c’est fait.', description: 'Terminer 10 tickets', icon: CheckCircle2, current: Math.min(completedTickets, 10), goal: 10, color: '#00ff97' },
    { name: 'Dans le flow', description: 'Cumuler 60 min de focus', icon: Flame, current: Math.min(Math.floor(focusMinutes), 60), goal: 60, color: '#ff9a75' },
    { name: 'Livré.', description: 'Terminer un projet', icon: Trophy, current: Math.min(completedProjects, 1), goal: 1, color: '#ffcc66' },
    { name: 'Deep work', description: 'Finir une session de 45 min', icon: Target, current: Math.min(longestSession, 45), goal: 45, color: '#bfa4ff' },
    { name: 'À ton image', description: 'Ajouter ton nom et une photo', icon: UserRound, current: Number(Boolean(data.profile.name.trim())) + Number(Boolean(data.profile.avatar)), goal: 2, color: '#ff80e8' },
  ];
  achievements.push(
    { name: 'Régulier', description: '7 jours de focus d’affilée', icon: CalendarCheck, current: Math.min(bestStreak, 7), goal: 7, color: '#6fd3ff' },
    { name: 'Marathon', description: 'Cumuler 10 h de focus', icon: Mountain, current: Math.min(Math.floor(focusMinutes), 600), goal: 600, color: '#ffa86b' },
    { name: 'Bâtisseur', description: 'Créer 5 projets', icon: Hammer, current: Math.min(data.projects.length, 5), goal: 5, color: '#9ad36a' },
    { name: 'Centurion', description: 'Terminer 50 tickets', icon: Crown, current: Math.min(completedTickets, 50), goal: 50, color: '#f5c542' },
  );
  const unlocked = achievements.filter(a => a.current >= a.goal).length;
  const nextBadge = achievements.filter(a => a.current < a.goal).sort((a, b) => b.current / b.goal - a.current / a.goal)[0];
  const levelTitle = levelTitles[Math.min(levelTitles.length - 1, level - 1)];
  const originColors: Record<string, string> = { Tickets: '#3ed7a0', Projets: '#ffb35c', Focus: '#6b8cff', Profil: '#ec62f0' };
  const modules = data.academics.modules;
  const graded = modules.filter((module): module is Module & { grade: number } => module.grade !== null);
  const gradedCredits = graded.reduce((sum, module) => sum + module.credits, 0), totalCredits = modules.reduce((sum, module) => sum + module.credits, 0);
  const estimate = gradedCredits > 0 ? graded.reduce((sum, module) => sum + module.grade * module.credits, 0) / gradedCredits : null;
  const plotted = graded.slice(0, 8);
  const official = data.academics.officialGpa;
  return <div className="progression-page">
    <div className="page-head"><div><h1>Progression</h1></div><Button variant="secondary" onClick={() => { void openLink('https://my.epitech.eu/').catch(e => toast(errorText(e), true)); }}><GraduationCap size={17}/> My Epitech</Button></div>
    <div className="progress-tabs" role="tablist" aria-label="Vue de progression">{([{id:'activity',label:'Activité',icon:Zap},{id:'academics',label:'GPA & modules',icon:GraduationCap},{id:'badges',label:'Badges',icon:Trophy}] as const).map(item=><button role="tab" aria-selected={tab===item.id} key={item.id} onClick={()=>setTab(item.id)}><item.icon size={16}/>{item.label}</button>)}</div>
    {tab==='activity'&&<div className="progress-tab-panel" role="tabpanel" aria-label="Activité">    <section className="progress-level-card panel" aria-label="Expérience personnelle">
      <div className="progress-level-summary"><div className="progress-level-ring" aria-hidden="true"><svg viewBox="0 0 100 100"><circle className="progress-level-ring-track" cx="50" cy="50" r="44"/><circle className="progress-level-ring-value" cx="50" cy="50" r="44" pathLength={100} strokeDasharray="100 100" strokeDashoffset={100-levelPercent}/></svg><span>{level}</span></div><div><span className="progress-level-label">Niveau {level} · <em>{levelTitle}</em></span><strong>{integerFormat(xp)} <small>XP</small></strong></div><span className="progress-xp-next" title="Les XP suivent ton activité : rouvrir un ticket ou supprimer une session retire les XP associés.">{integerFormat(250 - inLevel)} XP avant le niveau {level + 1}</span></div>
      <div className="progress-level-track" role="progressbar" aria-label={`Progression vers le niveau ${level + 1}`} aria-valuemin={0} aria-valuemax={250} aria-valuenow={inLevel}><span style={{ width: `${levelPercent}%` }}/></div>
      <div className="progress-origin-grid">{origins.map(({ name, icon: Icon, value, rule }) => <div key={name} title={rule} style={{ '--origin-color': originColors[name] } as CSSProperties}><span className="progress-origin-icon"><Icon size={14}/></span><span>{name}</span><strong>{integerFormat(value)} XP</strong><i className="progress-origin-share"><b style={{ width: `${xp ? value / xp * 100 : 0}%` }}/></i></div>)}</div>
      {nextBadge && <button type="button" className="progress-next-badge" onClick={() => setTab('badges')} style={{ '--badge-color': nextBadge.color } as CSSProperties}><span className="progress-next-icon"><nextBadge.icon size={16}/></span><span><small>Prochain badge</small><strong>{nextBadge.name}</strong></span><span className="progress-next-track"><b style={{ width: `${nextBadge.current / nextBadge.goal * 100}%` }}/></span><small>{integerFormat(nextBadge.current)} / {integerFormat(nextBadge.goal)}</small><Sparkles size={14}/></button>}
    </section>
<ActivityHeatmap data={data}/><AppUsage data={data} onEnable={()=>openFocus?.()}/>
<section className="progress-ranking panel"><div className="progress-ranking-head"><div><h2>Classement de mes projets</h2><span>Temps de focus</span></div><div className="progress-periods" aria-label="Période du classement">{([{id:'week',label:'Semaine'},{id:'month',label:'Mois'},{id:'all',label:'Tout'}] as const).map(item=><button key={item.id} aria-pressed={period===item.id} className={period===item.id?'active':''} onClick={()=>setPeriod(item.id)}>{item.label}</button>)}</div></div><div className="progress-ranking-summary"><span><Clock3 size={16}/><strong>{duration(periodMinutes)}</strong> sur la période</span><span><Flame size={16}/><strong>{streak}</strong> jour{streak>1?'s':''} de suite</span><span><Trophy size={16}/><strong>{bestStreak}</strong> record de série</span></div>{ranked.length?<div className="progress-ranking-list"><div className="progress-ranking-labels"><span>Projet</span><span>Temps</span></div>{ranked.map(({project,minutes,done},index)=><div className={`progress-ranking-row ${index===0&&minutes>0?'leading':''}`} key={project.id}><span className={`progress-rank ${minutes>0&&index<3?`medal-${index+1}`:''}`}>{minutes>0&&index<3?<Medal size={16}/>:String(index+1).padStart(2,'0')}</span><ProjectIcon project={project} size={20}/><div className="progress-ranking-name"><strong>{project.name}</strong><small>{done} ticket{done>1?'s':''} terminé{done>1?'s':''}</small></div><div className="progress-ranking-bar"><span style={{width:`${ranked[0].minutes?minutes/ranked[0].minutes*100:0}%`,background:`linear-gradient(90deg,${project.color},color-mix(in srgb,${project.color} 45%,white))`}}/></div><strong className="progress-ranking-duration">{duration(minutes)}</strong></div>)}</div>:<Empty icon={FolderGit2} title="Aucun projet"/>}{(minutesByProject.get('')||0)>0&&<div className="progress-free-focus"><span>Sessions libres</span><strong>{duration(minutesByProject.get('')||0)}</strong></div>}</section></div>}
    {tab==='badges'&&<div className="progress-tab-panel" role="tabpanel" aria-label="Badges">    <section className="progress-achievements"><div className="progress-section-title"><h2>Badges</h2><Badge>{unlocked} / {achievements.length}</Badge></div><div className="progress-badge-grid">{achievements.map(({ name, description, icon: Icon, current, goal, color }) => { const earned = current >= goal; return <div key={name} className={`progress-badge-card panel ${earned ? 'earned' : 'locked'}`} style={{ '--badge-color': color } as CSSProperties}><div className="progress-badge-icon"><Icon size={27}/>{earned ? <span><Check size={10}/></span> : <span><LockKeyhole size={9}/></span>}</div><strong>{name}</strong><p>{description}</p><div className="progress-badge-progress"><span style={{ width: `${Math.min(100, current / goal * 100)}%` }}/></div><small>{earned ? 'Débloqué' : `${integerFormat(current)} / ${integerFormat(goal)}`}</small></div>; })}</div></section>
</div>}
    {tab==='academics'&&<div className="progress-tab-panel" role="tabpanel" aria-label="GPA et modules">    <section className="progress-academics"><div className="progress-section-title"><div><h2>Parcours</h2><span>{data.academics.semester || 'Mon semestre'}</span></div><Button variant="ghost" onClick={() => setAcademicEditor(true)}><Settings2 size={15}/> Modifier</Button></div><div className="progress-academic-stats"><button className="panel progress-stat official" onClick={() => setAcademicEditor(true)}><div className="progress-stat-label"><GraduationCap size={17}/><span>GPA officiel</span><Pencil size={13}/></div><strong>{official === null ? '—' : gradeFormat(official)}<small>/ 4</small></strong><span className="progress-stat-caption">{official === null ? 'À renseigner' : 'Saisi depuis ton relevé'}</span></button><div className="panel progress-stat estimate"><div className="progress-stat-label"><BarChart3 size={17}/><span>Estimation locale</span><Info size={13} aria-label="Somme des notes multipliées par leurs crédits, divisée par le total des crédits notés"/></div><strong>{estimate === null ? '—' : gradeFormat(estimate)}<small>/ 4</small></strong><span className="progress-stat-caption">Pondérée par les ECTS · non officielle</span></div><div className="panel progress-stat credits"><div className="progress-stat-label"><FolderGit2 size={17}/><span>Crédits renseignés</span></div><strong>{totalCredits.toLocaleString('fr-FR')}<small>ECTS</small></strong><span className="progress-stat-caption">{gradedCredits.toLocaleString('fr-FR')} ECTS notés · {modules.length} module{modules.length !== 1 ? 's' : ''}</span></div></div>
      <div className="progress-academic-grid"><div className="panel progress-modules"><div className="progress-module-head"><h3>Mes modules <span>{modules.length}</span></h3><Button variant="primary" onClick={() => setModuleEditor('new')}><Plus size={15}/> Ajouter</Button></div>{modules.length ? <div className="progress-table-scroll"><table className="progress-module-table"><thead><tr><th scope="col">Module</th><th scope="col">ECTS</th><th scope="col">Note / 4</th><th scope="col"><span className="progress-sr-only">Actions</span></th></tr></thead><tbody>{modules.map(module => <tr key={module.id}><th scope="row">{module.title}</th><td>{module.credits.toLocaleString('fr-FR')}</td><td>{module.grade === null ? <span className="progress-pending-grade">À venir</span> : <span className={`progress-grade ${module.grade >= 3 ? 'high' : module.grade >= 2 ? 'medium' : 'low'}`}>{gradeFormat(module.grade)}</span>}</td><td><div className="progress-row-actions"><IconButton label={`Modifier ${module.title}`} onClick={() => setModuleEditor(module)}><Pencil size={14}/></IconButton><IconButton label={`Supprimer ${module.title}`} onClick={() => setRemoveModule(module)}><Trash2 size={14}/></IconButton></div></td></tr>)}</tbody></table></div> : <Empty icon={GraduationCap} title="Aucun module" action={<Button onClick={() => setModuleEditor('new')}><Plus size={15}/> Ajouter un module</Button>}/>}</div><div className="panel progress-chart"><div className="progress-chart-head"><h3>Notes par module</h3><Badge>/ 4</Badge></div>{plotted.length ? <><div className="progress-grade-bars">{plotted.map(module => <div className="progress-grade-bar" key={module.id}><div><span title={module.title}>{module.title}</span><strong>{gradeFormat(module.grade)}</strong></div><div className="progress-grade-track" role="meter" aria-label={module.title} aria-valuenow={module.grade} aria-valuemin={0} aria-valuemax={4}><span style={{ width: `${module.grade / 4 * 100}%` }}/><i/><i/><i/></div></div>)}</div><div className="progress-chart-axis"><span>0</span><span>1</span><span>2</span><span>3</span><span>4</span></div>{graded.length > 8 && <p className="progress-chart-note">8 premiers modules notés sur {graded.length}.</p>}</> : <Empty icon={BarChart3} title="Aucune note"/>}</div></div>
    </section>
</div>}
    {moduleEditor && <ModuleEditor initial={moduleEditor === 'new' ? undefined : moduleEditor} onClose={() => setModuleEditor(null)}/>}
    {academicEditor && <AcademicEditor onClose={() => setAcademicEditor(false)}/>}
    {removeModule && <Confirm title="Supprimer ce module ?" onClose={() => setRemoveModule(null)} onConfirm={() => { update(prev => ({ ...prev, academics: { ...prev.academics, modules: prev.academics.modules.filter(module => module.id !== removeModule.id) } })); toast('Module supprimé'); setRemoveModule(null); }}>« {removeModule.title} » sera retiré de ton estimation locale.</Confirm>}
  </div>;
}
