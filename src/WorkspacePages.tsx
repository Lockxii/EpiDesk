import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, ReactNode } from 'react';
import { ArrowDownToLine, ArrowUpToLine, CalendarDays, Camera, Check, Clock3, ExternalLink, GraduationCap, HardDrive, History, MapPin, Monitor, Moon, ShieldCheck, Sun, UserRound, X } from 'lucide-react';
import { useStore } from './store';
import { errorText, exportData, importData, listBackups, native, openLink, prepareWorkspace, readBackup } from './bridge';
import type { Backup } from './bridge';
import { localDate, readableDate, profileSchema, settingsSchema, workspaceSchema } from './model';
import type { CalendarEvent, Workspace } from './model';
import { Button, Field, IconButton, Modal } from './ui';
import './workspace.css';
import { BoardSettings } from './BoardSettings';
import { Personalization, ProfileBannerEditor, ProfileCover } from './Personalization';
import type { SettingsSection } from './Personalization';
import { CalendarRange, Columns3, LayoutDashboard, NotebookPen, Palette, Ticket } from 'lucide-react';

const settingsSections: { id: SettingsSection; label: string; hint: string; description: string; icon: typeof Palette }[] = [
  { id: 'interface', label: 'Interface', hint: 'Thème, couleurs, police', description: 'Thème clair ou sombre, couleur d’accent, police, densité et page d’ouverture.', icon: Palette },
  { id: 'home', label: 'Accueil et profil', hint: 'Bannières, sections', description: 'Ce qui s’affiche sur l’accueil et l’apparence de ton profil.', icon: LayoutDashboard },
  { id: 'tickets', label: 'Tickets', hint: 'Statuts, priorités, cartes', description: 'Les statuts (colonnes), les priorités, la palette et ce que montrent les cartes.', icon: Ticket },
  { id: 'focus', label: 'Focus', hint: 'Durées, pauses, suivi', description: 'Durées des sessions et des pauses, son de fin et suivi des applications.', icon: Clock3 },
  { id: 'agenda', label: 'Agenda', hint: 'Vue, horaires', description: 'Vue par défaut, heure de début de journée et week-ends.', icon: CalendarRange },
  { id: 'notes', label: 'Notes', hint: 'Police, taille, largeur', description: 'Police, taille du texte, largeur de la page et correcteur des notes.', icon: NotebookPen },
  { id: 'data', label: 'Données', hint: 'Sauvegardes', description: 'Exporter ou restaurer ton espace, confidentialité et réinitialisation.', icon: HardDrive },
];

const coverColors = { blue: '#013AFB', green: '#00ff97', coral: '#ff5a3a', pink: '#ff1ef7' } as const;
const initialLetters = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(x => x.charAt(0)).join('').toUpperCase() || 'EP';
const trimUrl = (url: string) => url.trim();
function validWebUrl(value: string) {
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password; } catch { return false; }
}
function PageTitle({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="page-head"><h1>{title}</h1>{children}</div>;
}

export function Profile() {
  const { data, update, toast, flush } = useStore();
  const [draft, setDraft] = useState(data.profile);
  const [skills, setSkills] = useState(data.profile.skills.join(', '));
  const [saving, setSaving] = useState(false);
  const upload = useRef<HTMLInputElement>(null);
  const field = <K extends keyof Workspace['profile']>(key: K, value: Workspace['profile'][K]) => setDraft(old => ({ ...old, [key]: value }));
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const result = profileSchema.safeParse({ ...draft, name: draft.name.trim(), handle: draft.handle.trim().replace(/^@+/, ''), skills: [...new Set(skills.split(',').map(s => s.trim()).filter(Boolean))], github: trimUrl(draft.github), website: trimUrl(draft.website) });
    if (!result.success) { toast('Vérifie les champs et limite les compétences à 20.', true); return; }
    if ([result.data.github, result.data.website].some(url => url && !validWebUrl(url))) { toast('Utilise des liens complets en https://.', true); return; }
    setSaving(true);
    try { update(prev => ({ ...prev, profile: result.data })); await flush(); setDraft(result.data); setSkills(result.data.skills.join(', ')); toast('Profil enregistré'); } catch (error) { toast(errorText(error), true); } finally { setSaving(false); }
  };
  const chooseAvatar = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]; event.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 1024 * 1024) { toast('PNG, JPG ou WebP · 1 Mo maximum', true); return; }
    try {
      const value = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('Image illisible')); reader.readAsDataURL(file); });
      await new Promise<void>((resolve, reject) => { const image = new Image(); image.onload = () => image.width && image.height ? resolve() : reject(new Error('Image invalide')); image.onerror = () => reject(new Error('Image invalide')); image.src = value; });
      field('avatar', value);
    } catch (error) { toast(errorText(error), true); }
  };
  const previewSkills = skills.split(',').map(s => s.trim()).filter(Boolean).slice(0, 8);
  return <section className="workspace-page">
    <PageTitle title="Profil" />
    <div className="profile-layout">
      <aside className="profile-preview panel" style={{ '--cover': coverColors[draft.cover] } as React.CSSProperties}>
        <ProfileCover profile={draft} />
        <div className="profile-preview-body">
          <div className="profile-avatar-wrap"><div className="profile-avatar">{draft.avatar ? <img src={draft.avatar} alt="Avatar du profil" /> : initialLetters(draft.name)}</div><button className="avatar-camera" onClick={() => upload.current?.click()} aria-label="Changer mon avatar"><Camera size={16} /></button></div>
          <h2>{draft.name || 'Ton nom ici'}</h2><span className="profile-handle">@{draft.handle || 'étudiant'}</span>
          {draft.bio && <p className="profile-bio">{draft.bio}</p>}
          <div className="profile-meta"><span><GraduationCap size={16} />{draft.course || 'Epitech'}</span><span><MapPin size={16} />{draft.campus || 'Lille'}</span>{draft.startDate && <span><CalendarDays size={16} />Rentrée · {readableDate(draft.startDate, true)} {draft.startDate.slice(0, 4)}</span>}</div>
          <div className="skill-tags">{previewSkills.map((skill, i) => <span key={`${skill}-${i}`}>{skill}</span>)}</div>
          
        </div>
      </aside>
      <form className="panel profile-form" onSubmit={save}>
        <div className="workspace-section-heading"><div className="section-icon"><UserRound size={18} /></div><h2>Informations personnelles</h2></div>
        <div className="form-grid">
          <Field label="Nom"><input className="input" value={draft.name} onChange={e => field('name', e.target.value)} maxLength={70} placeholder="Ton prénom ou pseudo" autoComplete="name" /></Field>
          <Field label="Pseudo"><input className="input" value={draft.handle} onChange={e => field('handle', e.target.value)} maxLength={60} placeholder="étudiant" /></Field>
          <Field label="E-mail"><input className="input" type="email" value={draft.email} onChange={e => field('email', e.target.value)} maxLength={150} placeholder="toi@epitech.eu" autoComplete="email" /></Field>
          <Field label="Campus"><input className="input" value={draft.campus} onChange={e => field('campus', e.target.value)} maxLength={60} placeholder="Lille" /></Field>
          <Field label="Formation"><input className="input" value={draft.course} onChange={e => field('course', e.target.value)} maxLength={80} placeholder="Epitech" /></Field>
          <Field label="Date de rentrée"><input className="input" type="date" value={draft.startDate} onChange={e => field('startDate', e.target.value)} /></Field>
        </div>
        <Field label="Bio"><textarea className="textarea" rows={2} maxLength={220} value={draft.bio} onChange={e => field('bio', e.target.value)} placeholder="À propos de toi" /></Field>
        <Field label="Compétences" hint="Séparées par des virgules"><input className="input" value={skills} onChange={e => setSkills(e.target.value)} maxLength={820} placeholder="C, Linux, Design…" /></Field>
        <div className="form-grid"><Field label="GitHub"><input className="input" type="url" value={draft.github} maxLength={2000} onChange={e => field('github', e.target.value)} placeholder="https://github.com/…" /></Field><Field label="Site ou portfolio"><input className="input" type="url" value={draft.website} maxLength={2000} onChange={e => field('website', e.target.value)} placeholder="https://…" /></Field></div>
        <div className="profile-appearance"><div className="profile-banner-field"><span className="field-label">Bannière</span><ProfileBannerEditor profile={draft} preview={false} onChange={value => setDraft(old => ({ ...old, ...value }))} /></div><div className="avatar-actions"><Button type="button" variant="secondary" onClick={() => upload.current?.click()}><Camera size={16} /> Photo</Button>{draft.avatar && <IconButton type="button" label="Retirer la photo" onClick={() => field('avatar', '')}><X size={17} /></IconButton>}</div></div>
        <input type="file" ref={upload} accept="image/png,image/jpeg,image/webp" onChange={chooseAvatar} hidden />
        <div className="form-actions"><Button type="submit" disabled={saving}><Check size={17} />{saving ? 'Enregistrement…' : 'Enregistrer'}</Button></div>
      </form>
    </div>
  </section>;
}

export { Resources } from './Links';

type AgendaItem = { id: string; title: string; date: string; time: string; kind: CalendarEvent['kind']; source: 'event' | 'project' | 'ticket'; duration?: number; location?: string };
function shiftDate(value: string, days: number) { const date = new Date(`${value}T12:00:00`); date.setDate(date.getDate() + days); return Number.isNaN(date.getTime()) ? '' : localDate(date); }
function lastRecurrenceDate(value: string) { const date = new Date(`${value}T12:00:00`); date.setFullYear(date.getFullYear() + 1); return Number.isNaN(date.getTime()) ? '' : localDate(date); }
export function weeklyDates(start: string, end: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || localDate(new Date(`${start}T12:00:00`)) !== start || localDate(new Date(`${end}T12:00:00`)) !== end || end < start || end > lastRecurrenceDate(start)) return [];
  const result: string[] = [];
  for (let next = start; next <= end && result.length < 54; next = shiftDate(next, 7)) result.push(next);
  return result;
}
function icsText(value: string) { return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,'); }
function foldIcs(line: string) {
  const encoder = new TextEncoder(); let folded = '', length = 0;
  for (const char of line) { const bytes = encoder.encode(char).length; if (length + bytes > 75) { folded += '\r\n '; length = 1; } folded += char; length += bytes; }
  return folded;
}
export function calendarIcs(items: AgendaItem[], stamp = new Date()) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//EpiDesk//Agenda 1.0//FR', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:EpiDesk'];
  const created = stamp.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  for (const item of items) {
    lines.push('BEGIN:VEVENT', `UID:epidesk-${item.source}-${encodeURIComponent(item.id)}@epidesk.local`, `DTSTAMP:${created}`, `SUMMARY:${icsText(item.title)}`);
    if (item.time) {
      // Floating local times retain the hour shown in EpiDesk, without a machine-specific timezone conversion.
      const end = new Date(`${item.date}T${item.time}:00Z`); end.setUTCMinutes(end.getUTCMinutes() + (item.duration || 60));
      lines.push(`DTSTART:${item.date.replace(/-/g, '')}T${item.time.replace(':', '')}00`, `DTEND:${end.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, '')}`);
    } else lines.push(`DTSTART;VALUE=DATE:${item.date.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${shiftDate(item.date, 1).replace(/-/g, '')}`);
    if (item.location) lines.push(`LOCATION:${icsText(item.location)}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR'); return lines.map(foldIcs).join('\r\n') + '\r\n';
}
export function Settings() {
  const [section, setSection] = useState<SettingsSection>('interface');
  const current = settingsSections.find(item => item.id === section)!;
  const { data, update, toast, flush } = useStore();
  const [incoming, setIncoming] = useState<Workspace | null>(null), [busy, setBusy] = useState(false);
  const [numbers, setNumbers] = useState({ focusMinutes: String(data.settings.focusMinutes), breakMinutes: String(data.settings.breakMinutes), weeklyGoal: String(data.settings.weeklyGoal), longBreakMinutes: String(data.settings.longBreakMinutes), longBreakEvery: String(data.settings.longBreakEvery) });
  const fileInput = useRef<HTMLInputElement>(null), [backups, setBackups] = useState<Backup[]>([]);
  // Dated copies written by the desktop app: one per day for ten days, plus the state from before this session.
  useEffect(() => { let alive = true; if (section === 'data' && native) void listBackups().then(list => { if (alive) setBackups(list); }).catch(() => {}); return () => { alive = false; }; }, [section]);
  const backupLabel = (backup: Backup) => { const day = /^workspace-(\d{4}-\d{2}-\d{2})\.json$/.exec(backup.name)?.[1]; return day ? new Date(`${day}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : 'Avant cette session'; };
  const openBackup = async (name: string) => { setBusy(true); try { setIncoming(await readBackup(name)); } catch (error) { toast('Sauvegarde illisible. ' + errorText(error).slice(0, 130), true); } finally { setBusy(false); } };
  const patch = (settings: Partial<Workspace['settings']>) => update(prev => ({ ...prev, settings: { ...prev.settings, ...settings } }));
  const saveNumber = (key: keyof typeof numbers) => {
    const result = settingsSchema.safeParse({ ...data.settings, [key]: Number(numbers[key]) });
    if (!result.success) { setNumbers(prev => ({ ...prev, [key]: String(data.settings[key]) })); toast(key === 'weeklyGoal' ? 'Objectif : de 30 à 3 000 minutes.' : key === 'focusMinutes' ? 'Session : de 1 à 180 minutes.' : key === 'longBreakMinutes' ? 'Pause longue : de 1 à 90 minutes.' : key === 'longBreakEvery' ? 'Cycle : de 2 à 12 sessions.' : 'Pause : de 1 à 60 minutes.', true); return; }
    patch({ [key]: result.data[key] }); setNumbers(prev => ({ ...prev, [key]: String(result.data[key]) }));
  };
  const download = async () => { setBusy(true); try { await flush(); if (await exportData(data)) toast('Sauvegarde exportée'); } catch (error) { toast(errorText(error), true); } finally { setBusy(false); } };
  const startImport = async () => { if (!native) { fileInput.current?.click(); return; } setBusy(true); try { const result = await importData(); if (result) setIncoming(result); } catch (error) { toast('Import refusé : sauvegarde invalide ou incompatible. ' + errorText(error).slice(0, 130), true); } finally { setBusy(false); } };
  const browserImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]; event.target.value = ''; if (!file) return;
    if (file.size > 64 * 1024 * 1024) { toast('64 Mo maximum par sauvegarde.', true); return; }
    try { setIncoming(workspaceSchema.parse(JSON.parse(await file.text()))); } catch { toast('Cette sauvegarde est invalide ou incompatible.', true); }
  };
  const confirmImport = async () => {
    if (!incoming) return; setBusy(true);
    try { const checked = await prepareWorkspace(workspaceSchema.parse(incoming)); update(checked); await flush(); setIncoming(null); setNumbers({ focusMinutes: String(checked.settings.focusMinutes), breakMinutes: String(checked.settings.breakMinutes), weeklyGoal: String(checked.settings.weeklyGoal), longBreakMinutes: String(checked.settings.longBreakMinutes), longBreakEvery: String(checked.settings.longBreakEvery) }); toast('Espace restauré'); } catch (error) { toast(errorText(error), true); } finally { setBusy(false); }
  };
  return <section className="workspace-page settings-page"><PageTitle title="Paramètres" />
    <div className="settings-shell">
      <nav className="settings-nav" role="tablist" aria-orientation="vertical" aria-label="Sections des paramètres">{settingsSections.map(item => <button key={item.id} type="button" role="tab" aria-selected={section === item.id} className={section === item.id ? 'active' : ''} onClick={() => setSection(item.id)}><item.icon size={17} /><span><strong>{item.label}</strong><small>{item.hint}</small></span></button>)}</nav>
      <div className="settings-panel" role="tabpanel" aria-label={current.label}>
        <header className="settings-panel-head"><h2>{current.label}</h2><p>{current.description}</p></header>
        <div className="settings-panel-body">
          {section === 'interface' && <><section className="panel settings-card"><div className="workspace-section-heading"><div className="section-icon"><Sun size={19} /></div><h2>Apparence</h2></div><div className="theme-options">{([{ key: 'dark', name: 'Sombre', Icon: Moon }, { key: 'light', name: 'Clair', Icon: Sun }, { key: 'system', name: 'Système', Icon: Monitor }] as const).map(({ key, name, Icon }) => <button key={key} className={`theme-option theme-${key} ${data.settings.theme === key ? 'active' : ''}`} aria-pressed={data.settings.theme === key} onClick={() => patch({ theme: key })}><span className="theme-miniature"><i /><span><i /><i /><i /></span></span><span><Icon size={16} />{name}{data.settings.theme === key && <Check size={16} />}</span></button>)}</div><label className="settings-switch-row"><span><strong>Animations réduites</strong></span><input className="settings-switch" type="checkbox" role="switch" checked={data.settings.reduceMotion} onChange={e => patch({ reduceMotion: e.target.checked })} /></label><label className="settings-switch-row"><span><strong>Notifications</strong><small>Fin d’une session Focus, événement qui commence, échéances du jour. Dans l’application de bureau.</small></span><input className="settings-switch" type="checkbox" role="switch" checked={data.settings.notifications} onChange={e => patch({ notifications: e.target.checked })} /></label></section><Personalization section="interface" /></>}
          {section === 'home' && <Personalization section="home" />}
          {section === 'tickets' && <><section className="panel settings-card"><div className="workspace-section-heading"><div className="section-icon"><Columns3 size={19} /></div><h2>Statuts, priorités et couleurs</h2></div><p className="settings-intro">Les statuts sont les colonnes du tableau. Tu peux aussi les gérer avec un clic droit sur une colonne, ou en créer un depuis la fiche d’un ticket.</p><BoardSettings /></section><Personalization section="tickets" /></>}
          {section === 'focus' && <><section className="panel settings-card"><div className="workspace-section-heading"><div className="section-icon"><Clock3 size={19} /></div><h2>Focus</h2></div><div className="settings-number-grid"><Field label="Session focus"><div className="number-with-unit"><input type="number" min={1} max={180} value={numbers.focusMinutes} onChange={e => setNumbers(old => ({ ...old, focusMinutes: e.target.value }))} onBlur={() => saveNumber('focusMinutes')} aria-label="Durée d’une session focus" /><span>min</span></div></Field><Field label="Pause"><div className="number-with-unit"><input type="number" min={1} max={60} value={numbers.breakMinutes} onChange={e => setNumbers(old => ({ ...old, breakMinutes: e.target.value }))} onBlur={() => saveNumber('breakMinutes')} aria-label="Durée d’une pause" /><span>min</span></div></Field><Field label="Objectif hebdo"><div className="number-with-unit"><input type="number" min={30} max={3000} value={numbers.weeklyGoal} onChange={e => setNumbers(old => ({ ...old, weeklyGoal: e.target.value }))} onBlur={() => saveNumber('weeklyGoal')} aria-label="Objectif hebdomadaire de focus" /><span>min</span></div></Field><Field label="Pause longue"><div className="number-with-unit"><input type="number" min={1} max={90} value={numbers.longBreakMinutes} onChange={e => setNumbers(old => ({ ...old, longBreakMinutes: e.target.value }))} onBlur={() => saveNumber('longBreakMinutes')} aria-label="Durée d’une pause longue" /><span>min</span></div></Field><Field label="Pause longue toutes les"><div className="number-with-unit"><input type="number" min={2} max={12} value={numbers.longBreakEvery} onChange={e => setNumbers(old => ({ ...old, longBreakEvery: e.target.value }))} onBlur={() => saveNumber('longBreakEvery')} aria-label="Nombre de sessions avant une pause longue" /><span>sessions</span></div></Field></div><label className="settings-switch-row"><span><strong>Enchaîner automatiquement la pause</strong><small>Quand le minuteur Pomodoro arrive à zéro</small></span><input className="settings-switch" type="checkbox" role="switch" checked={data.settings.autoBreak} onChange={e => patch({ autoBreak: e.target.checked })} /></label><label className="settings-switch-row"><span><strong>Son de fin de session</strong><small>Un court signal sonore généré localement</small></span><input className="settings-switch" type="checkbox" role="switch" checked={data.settings.focusSound} onChange={e => patch({ focusSound: e.target.checked })} /></label></section><Personalization section="focus" /></>}
          {section === 'agenda' && <Personalization section="agenda" />}
          {section === 'notes' && <Personalization section="notes" />}
          {section === 'data' && <><section className="panel settings-card"><div className="workspace-section-heading"><div className="section-icon"><HardDrive size={19} /></div><h2>Sauvegardes</h2></div><div className="backup-actions"><Button variant="secondary" onClick={() => void download()} disabled={busy}><ArrowDownToLine size={17} /> Exporter</Button><Button variant="secondary" onClick={() => void startImport()} disabled={busy}><ArrowUpToLine size={17} /> Importer</Button></div><input ref={fileInput} hidden type="file" accept=".json,application/json" onChange={browserImport} />{native && <div className="backup-history"><h3><History size={15} /> Copies automatiques</h3><p className="settings-intro">Une copie par jour est gardée dix jours sur cet ordinateur, en plus de l’état d’avant cette session.</p>{backups.length ? <div className="backup-history-list">{backups.map(backup => <div key={backup.name}><span><strong>{backupLabel(backup)}</strong><small>{new Date(backup.modified * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })} · {backup.size < 1024 * 1024 ? `${Math.max(1, Math.round(backup.size / 1024))} Ko` : `${(backup.size / 1024 / 1024).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo`}</small></span><Button variant="secondary" disabled={busy} onClick={() => void openBackup(backup.name)}>Restaurer…</Button></div>)}</div> : <p className="muted">Aucune copie pour l’instant : la première est créée à la prochaine sauvegarde.</p>}</div>}</section><div className="panel settings-card settings-about-card"><aside className="settings-aside"><div className="panel settings-about"><details><summary><ShieldCheck size={16}/> Confidentialité</summary><p>Les données restent sur cet appareil. Les messages et le contexte que tu sélectionnes sont envoyés au fournisseur de l’agent. Les clés API restent dans le coffre système et ne sont pas exportées.</p></details><a href="https://www.epitech.eu/" onClick={e => { e.preventDefault(); void openLink('https://www.epitech.eu/').catch(error => toast(errorText(error), true)); }}>Epitech <ExternalLink size={13} /></a><small>Projet personnel indépendant.</small></div></aside></div><Personalization section="data" /></>}
        </div>
      </div>
    </div>
    {incoming && <Modal title="Restaurer cet espace ?" onClose={() => { if (!busy) setIncoming(null); }}><p className="muted">Cette sauvegarde remplacera ton espace actuel.</p><div className="import-preview">{[['Projets', incoming.projects.length], ['Tickets', incoming.tickets.length], ['Notes', incoming.notes.length], ['Agents', incoming.agents.length], ['Événements', incoming.events.length], ['Conversations', incoming.conversations.length]].map(([label, count]) => <div key={label}><strong>{count}</strong><span>{label}</span></div>)}</div><Button variant="secondary" onClick={() => void download()} disabled={busy}><ArrowDownToLine size={16} /> Sauvegarder l’espace actuel</Button><div className="form-actions"><Button variant="secondary" onClick={() => setIncoming(null)} disabled={busy}>Annuler</Button><Button onClick={() => void confirmImport()} disabled={busy}>{busy ? 'Restauration…' : 'Remplacer et restaurer'}</Button></div></Modal>}</section>;
}
