import { useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { Activity, CalendarDays, Check, ImagePlus, LayoutDashboard, Palette, PanelTop, Shapes, Ticket, Trash2, Type, UserRound } from 'lucide-react';
import { fontChoices, fontFamily, loadFont } from './fonts';
import { useEffect } from 'react';
import { useStore } from './store';
import { bannerPresets, defaultBanner } from './model';
import type { Workspace } from './model';
import { Button, Field, Select } from './ui';
import { ColorPicker } from './ColorPicker';
import { compressImage } from './rich-note';
import { errorText } from './bridge';
import './personalization.css';

type Settings = Workspace['settings'];
type BannerSettings = Settings['banner'];

export const accentPresets = [
  { name: 'Bleu Epitech', color: '#013AFB' }, { name: 'Indigo', color: '#5B5BF7' }, { name: 'Violet', color: '#8B5CF6' }, { name: 'Rose', color: '#E040C8' },
  { name: 'Corail', color: '#FF5A3A' }, { name: 'Ambre', color: '#D9901A' }, { name: 'Vert', color: '#0FA968' }, { name: 'Turquoise', color: '#0B9EAD' },
];
const presetNames: Record<BannerSettings['preset'], string> = { epitech: 'Epitech', aurora: 'Aurore', sunset: 'Couchant', night: 'Nuit', ocean: 'Océan', mono: 'Graphite' };

export function Banner({ banner, children, className = '' }: { banner: BannerSettings; children?: ReactNode; className?: string }) {
  if (banner.kind === 'none') return null;
  const image = banner.kind === 'image' && banner.image;
  return <div className={`app-banner banner-${banner.preset} banner-${banner.height} ${image ? 'has-image' : ''} ${className}`} style={image ? { backgroundImage: `url(${banner.image})`, backgroundPosition: `center ${banner.position}%` } : undefined}>
    {!image && <span className="app-banner-glow" aria-hidden="true" />}{children}
  </div>;
}

function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (value: T) => void; label: string }) {
  return <div className="segmented" role="radiogroup" aria-label={label}>{options.map(o => <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className={value === o.value ? 'active' : ''} onClick={() => onChange(o.value)}>{o.label}</button>)}</div>;
}
function Switch({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (value: boolean) => void; hint?: string }) {
  return <label className="settings-switch-row"><span><strong>{label}</strong>{hint && <small>{hint}</small>}</span><input className="settings-switch" type="checkbox" role="switch" checked={checked} onChange={e => onChange(e.target.checked)} /></label>;
}
function Card({ icon, title, children, aside }: { icon: ReactNode; title: string; children: ReactNode; aside?: ReactNode }) {
  return <section className="panel settings-card"><div className="workspace-section-heading"><div className="section-icon">{icon}</div><h2>{title}</h2>{aside}</div>{children}</section>;
}

const pageNames: [Settings['startPage'], string][] = [['dashboard', 'Accueil'], ['projects', 'Projets'], ['tickets', 'Tickets'], ['agenda', 'Agenda'], ['reminders', 'Rappels'], ['notes', 'Notes'], ['focus', 'Focus'], ['progression', 'Progression'], ['resources', 'Liens'], ['agents', 'Agents']];
const fontOptions = fontChoices.map(font => ({ value: font.id, label: `${font.name} · ${font.group}` }));

export type SettingsSection = 'interface' | 'home' | 'tickets' | 'focus' | 'agenda' | 'notes' | 'data';
export function Personalization({ section }: { section: SettingsSection }) {
  const { data, update, toast } = useStore();
  useEffect(() => { void loadFont(data.settings.font); }, [data.settings.font]);
  const settings = data.settings, upload = useRef<HTMLInputElement>(null), [busy, setBusy] = useState(false);
  const patch = (value: Partial<Settings>) => update(prev => ({ ...prev, settings: { ...prev.settings, ...value } }));
  const banner = (value: Partial<BannerSettings>) => update(prev => ({ ...prev, settings: { ...prev.settings, banner: { ...prev.settings.banner, ...value } } }));
  const chooseImage = async (file?: File) => {
    if (!file) return; setBusy(true);
    try { const image = await compressImage(file, 2200, 1_200_000); banner({ kind: 'image', image, position: 50 }); toast('Bannière mise à jour'); }
    catch (error) { toast(errorText(error), true); } finally { setBusy(false); }
  };
  const sections: [keyof Settings['dashboard'], string][] = [['stats', 'Statistiques'], ['projects', 'Projets'], ['agenda', 'À venir'], ['tasks', 'À faire'], ['week', 'Cette semaine']];
  const customAccent = !accentPresets.some(p => p.color.toLowerCase() === settings.accent.toLowerCase());
  const content: Record<SettingsSection, ReactNode> = {
    interface: <>
      <Card icon={<Palette size={19} />} title="Couleur d’accent">
        <div className="accent-grid" role="radiogroup" aria-label="Couleur d’accent">{accentPresets.map(p => <button key={p.color} type="button" role="radio" aria-checked={settings.accent.toLowerCase() === p.color.toLowerCase()} title={p.name} aria-label={p.name} className={`accent-swatch ${settings.accent.toLowerCase() === p.color.toLowerCase() ? 'active' : ''}`} style={{ '--swatch': p.color } as CSSProperties} onClick={() => patch({ accent: p.color })}>{settings.accent.toLowerCase() === p.color.toLowerCase() && <Check size={14} />}</button>)}</div>
        <div className={`accent-custom ${customAccent ? 'active' : ''}`}><span>Personnalisée</span><ColorPicker label="Couleur d’accent personnalisée" value={settings.accent} onChange={accent => patch({ accent })} colors={accentPresets.map(p => p.color)} compact /></div>
        <div className="accent-preview"><Button variant="primary"><Check size={15} />Bouton</Button><span className="accent-chip">Sélection</span><span className="accent-dot" /></div>
      </Card>
      <Card icon={<Shapes size={19} />} title="Interface">
        <Field label="Densité"><Segmented label="Densité de l’interface" value={settings.density} onChange={density => patch({ density })} options={[{ value: 'compact', label: 'Compacte' }, { value: 'normal', label: 'Normale' }, { value: 'comfortable', label: 'Aérée' }]} /></Field>
        <Field label="Arrondi des cartes"><Segmented label="Arrondi des cartes" value={settings.radius} onChange={radius => patch({ radius })} options={[{ value: 'compact', label: 'Net' }, { value: 'normal', label: 'Normal' }, { value: 'round', label: 'Arrondi' }]} /></Field>
        <Field label="Page à l’ouverture"><Select label="Page à l’ouverture" value={settings.startPage} onChange={value => patch({ startPage: value as Settings['startPage'] })} options={pageNames.map(([value, label]) => ({ value, label }))} /></Field>
      </Card>
      <Card icon={<Type size={19} />} title="Police">
        <Field label="Police de l’interface"><Select label="Police de l’interface" value={settings.font} onChange={font => patch({ font })} options={fontOptions} /></Field>
        <div className="font-preview" style={{ fontFamily: fontFamily(settings.font) }}><strong>Aa — Bonjour, voici ta police.</strong><span><em>Italique</em>, <b>gras</b> et chiffres 0123456789</span></div>
      </Card>
    </>,
    home: <>
      <Card icon={<PanelTop size={19} />} title="Bannière d’accueil">
        <Banner banner={settings.banner.kind === 'none' ? { ...settings.banner, kind: 'gradient' } : settings.banner} className={`banner-preview ${settings.banner.kind === 'none' ? 'is-off' : ''}`}>
          <div className="banner-preview-text"><small>{new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}</small><strong>{data.profile.name ? `Bonjour, ${data.profile.name.split(' ')[0]}` : 'Accueil'}</strong>{settings.greeting && <span>{settings.greeting}</span>}</div>
        </Banner>
        <div className="banner-controls">
          <Field label="Affichage"><Segmented label="Type de bannière" value={settings.banner.kind} onChange={kind => kind === 'image' && !settings.banner.image ? upload.current?.click() : banner({ kind })} options={[{ value: 'none', label: 'Aucune' }, { value: 'gradient', label: 'Dégradé' }, { value: 'image', label: 'Image' }]} /></Field>
          <Field label="Hauteur"><Segmented label="Hauteur de la bannière" value={settings.banner.height} onChange={height => banner({ height })} options={[{ value: 'small', label: 'Fine' }, { value: 'medium', label: 'Moyenne' }, { value: 'large', label: 'Grande' }]} /></Field>
        </div>
        <div className="banner-presets" role="radiogroup" aria-label="Dégradés">{bannerPresets.map(preset => <button key={preset} type="button" role="radio" aria-checked={settings.banner.kind === 'gradient' && settings.banner.preset === preset} className={`banner-preset banner-${preset} ${settings.banner.kind === 'gradient' && settings.banner.preset === preset ? 'active' : ''}`} onClick={() => banner({ kind: 'gradient', preset })}><span>{presetNames[preset]}</span>{settings.banner.kind === 'gradient' && settings.banner.preset === preset && <Check size={14} />}</button>)}</div>
        <div className="banner-image-row">
          <Button onClick={() => upload.current?.click()} disabled={busy}><ImagePlus size={16} />{busy ? 'Optimisation…' : settings.banner.image ? 'Changer l’image' : 'Choisir une image'}</Button>
          {settings.banner.image && <Button variant="ghost" onClick={() => banner({ image: '', kind: settings.banner.kind === 'image' ? 'gradient' : settings.banner.kind })}><Trash2 size={16} />Retirer l’image</Button>}
          {settings.banner.kind === 'image' && settings.banner.image && <label className="banner-position"><span>Cadrage vertical</span><input type="range" min={0} max={100} value={settings.banner.position} onChange={e => banner({ position: Number(e.target.value) })} aria-label="Cadrage vertical de la bannière" /></label>}
          <input ref={upload} hidden type="file" accept="image/png,image/jpeg,image/webp" aria-label="Image de bannière" onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; void chooseImage(file); }} />
        </div>
        <small className="settings-hint">L’image est compressée sur cet appareil et incluse dans tes sauvegardes.</small>
      </Card>
      <Card icon={<LayoutDashboard size={19} />} title="Page d’accueil">
        <Field label="Message sous le titre"><input className="input" maxLength={80} value={settings.greeting} placeholder="Ex. : Objectif du jour : finir le parser" onChange={e => patch({ greeting: e.target.value })} /></Field>
        <div className="settings-toggle-grid">{sections.map(([key, label]) => <Switch key={key} label={label} checked={settings.dashboard[key]} onChange={value => patch({ dashboard: { ...settings.dashboard, [key]: value } })} />)}</div>
      </Card>
      <Card icon={<UserRound size={19} />} title="Bannière du profil"><ProfileBannerEditor profile={data.profile} onChange={value => update(prev => ({ ...prev, profile: { ...prev.profile, ...value } }))} /></Card>
    </>,
    tickets: <>
      <Card icon={<Ticket size={19} />} title="Cartes de tickets">
        <div className="settings-toggle-grid">{([['project', 'Projet'], ['labels', 'Étiquettes'], ['description', 'Extrait de description'], ['priority', 'Priorité'], ['counts', 'Échéance, checklist, fichiers']] as [keyof Settings['ticketCard'], string][]).map(([key, label]) => <Switch key={key} label={label} checked={settings.ticketCard[key]} onChange={value => patch({ ticketCard: { ...settings.ticketCard, [key]: value } })} />)}</div>
      </Card>
    </>,
    focus: <>
      <Card icon={<Activity size={19} />} title="Suivi d’activité">
        <Switch label="Suivre en permanence" hint="Sinon, seulement pendant les sessions Focus. Nom de l’application et durée uniquement." checked={settings.trackAlways} onChange={trackAlways => patch({ trackAlways })} />
        <small className="settings-hint">{data.activity.enabled ? 'Le suivi est activé.' : 'Active d’abord le suivi depuis la page Focus.'} Historique conservé 90 jours sur cet appareil.</small>
      </Card>
    </>,
    agenda: <>
      <Card icon={<CalendarDays size={19} />} title="Agenda">
        <div className="settings-number-grid">
          <Field label="Vue par défaut"><Select label="Vue par défaut de l’agenda" value={settings.agendaView} onChange={value => patch({ agendaView: value as Settings['agendaView'] })} options={[{ value: 'day', label: 'Jour' }, { value: 'week', label: 'Semaine' }, { value: 'month', label: 'Mois' }]} /></Field>
          <Field label="Début de journée"><Select label="Heure affichée en premier" value={String(settings.agendaStartHour)} onChange={value => patch({ agendaStartHour: Number(value) })} options={Array.from({ length: 21 }, (_, h) => ({ value: String(h), label: `${String(h).padStart(2, '0')}:00` }))} /></Field>
        </div>
        <Switch label="Afficher les week-ends" hint="En vue semaine" checked={settings.agendaWeekends} onChange={agendaWeekends => patch({ agendaWeekends })} />
      </Card>
    </>,
    notes: <>
      <Card icon={<Type size={19} />} title="Notes">
          <Field label="Police des notes"><Select label="Police des notes" value={settings.notesFont} onChange={notesFont => patch({ notesFont })} options={[{ value: 'same', label: 'Identique à l’interface' }, ...fontOptions]} /></Field>
        <div className="settings-number-grid">
          <Field label="Texte des notes"><Segmented label="Taille du texte des notes" value={settings.notesSize} onChange={notesSize => patch({ notesSize })} options={[{ value: 'small', label: 'Petit' }, { value: 'normal', label: 'Normal' }, { value: 'large', label: 'Grand' }]} /></Field>
          <Field label="Largeur des notes"><Segmented label="Largeur des notes" value={settings.notesWidth} onChange={notesWidth => patch({ notesWidth })} options={[{ value: 'narrow', label: 'Étroite' }, { value: 'normal', label: 'Normale' }, { value: 'wide', label: 'Pleine' }]} /></Field>
        </div>
        <Switch label="Correcteur orthographique dans les notes" checked={settings.spellcheck} onChange={spellcheck => patch({ spellcheck })} />
      </Card>
    </>,
    data: <>
      <Button variant="ghost" className="personalization-reset" onClick={() => { patch({ accent: '#013AFB', radius: 'normal', greeting: '', banner: { ...defaultBanner }, dashboard: { stats: true, projects: true, agenda: true, tasks: true, week: true }, font: 'poppins', notesFont: 'same', notesSize: 'normal', notesWidth: 'normal', density: 'normal', ticketCard: { project: true, labels: true, description: false, priority: true, counts: true } }); toast('Personnalisation réinitialisée'); }}>Réinitialiser la personnalisation</Button>
    </>,
  };
  return <>{content[section]}</>;
}

export const coverColors = { blue: '#013AFB', green: '#00ff97', coral: '#ff5a3a', pink: '#ff1ef7' } as const;
const coverNames = { blue: 'Bleu Epitech', green: 'Vert Tech', coral: 'Corail Together', pink: 'Rose Tomorrow' } as const;
type Profile = Workspace['profile'];

// Shared by Settings → Personnalisation and the Profile page.
export function ProfileBannerEditor({ profile, onChange, preview = true }: { profile: Pick<Profile, 'cover' | 'banner'>; onChange: (value: Partial<Pick<Profile, 'cover' | 'banner'>>) => void; preview?: boolean }) {
  const { toast } = useStore();
  const [busy, setBusy] = useState(false);
  const pick = () => { const input = document.createElement('input'); input.type = 'file'; input.accept = 'image/png,image/jpeg,image/webp'; input.onchange = () => { void choose(input.files?.[0]); }; input.click(); };
  const banner = profile.banner, set = (value: Partial<Profile['banner']>) => onChange({ banner: { ...banner, ...value } });
  const choose = async (file?: File) => {
    if (!file) return; setBusy(true);
    try { set({ kind: 'image', image: await compressImage(file, 1800, 1_100_000), position: 50 }); }
    catch (error) { toast(errorText(error), true); } finally { setBusy(false); }
  };
  return <div className="profile-banner-editor">
    {preview && <ProfileCover profile={profile} className="profile-banner-preview" />}
    <Segmented label="Type de bannière du profil" value={banner.kind} onChange={kind => kind === 'image' && !banner.image ? pick() : set({ kind })} options={[{ value: 'color', label: 'Couleur' }, { value: 'gradient', label: 'Dégradé' }, { value: 'image', label: 'Image' }]} />
    {banner.kind === 'color' && <div className="cover-swatches">{(Object.keys(coverColors) as (keyof typeof coverColors)[]).map(key => <button type="button" key={key} title={coverNames[key]} aria-label={coverNames[key]} aria-pressed={profile.cover === key} style={{ background: coverColors[key] }} onClick={() => onChange({ cover: key })}>{profile.cover === key && <Check size={16} />}</button>)}</div>}
    {banner.kind === 'gradient' && <div className="banner-presets compact" role="radiogroup" aria-label="Dégradés du profil">{bannerPresets.map(preset => <button key={preset} type="button" role="radio" aria-checked={banner.preset === preset} className={`banner-preset banner-${preset} ${banner.preset === preset ? 'active' : ''}`} onClick={() => set({ preset })}><span>{presetNames[preset]}</span>{banner.preset === preset && <Check size={13} />}</button>)}</div>}
    {banner.kind === 'image' && <div className="banner-image-row"><Button onClick={() => pick()} disabled={busy}><ImagePlus size={15} />{busy ? 'Optimisation…' : banner.image ? 'Changer l’image' : 'Choisir une image'}</Button>{banner.image && <><label className="banner-position"><span>Cadrage</span><input type="range" min={0} max={100} value={banner.position} onChange={e => set({ position: Number(e.target.value) })} aria-label="Cadrage vertical de la bannière du profil" /></label><Button variant="ghost" onClick={() => set({ image: '', kind: 'color' })}><Trash2 size={15} />Retirer</Button></>}</div>}
  </div>;
}

export function ProfileCover({ profile, className = '' }: { profile: Pick<Profile, 'cover' | 'banner'>; className?: string }) {
  const banner = profile.banner, image = banner.kind === 'image' && banner.image;
  return <div className={`profile-cover cover-${profile.cover} ${banner.kind === 'gradient' ? `banner-${banner.preset} has-gradient` : ''} ${image ? 'has-image' : ''} ${className}`} style={{ '--cover': coverColors[profile.cover], ...(image ? { backgroundImage: `url(${banner.image})`, backgroundPosition: `center ${banner.position}%` } : {}) } as CSSProperties} aria-hidden="true" />;
}
