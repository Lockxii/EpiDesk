import { useMemo, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import { BookOpen, CalendarDays, Code2, Copy, ExternalLink, Folder, Globe, GraduationCap, LayoutGrid, Link2, List, Mail, MessageCircle, Music, Pencil, Plus, Search, Sparkles, Star, Trash2, Video, Wrench } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useStore } from './store';
import { errorText, openLink } from './bridge';
import { resourceIcons, resourceSchema, uid } from './model';
import type { Resource } from './model';
import { Button, Confirm, Field, IconButton, Modal, Select, useContextMenu } from './ui';
import type { MenuEntry } from './ui';
import { ColorPicker } from './ColorPicker';

const builtIn: Record<string, { label: string; icon: LucideIcon; color: string }> = {
  campus: { label: 'Campus', icon: GraduationCap, color: '#4f74f5' },
  dev: { label: 'Développement', icon: Code2, color: '#1fa774' },
  ai: { label: 'IA', icon: Sparkles, color: '#8a6cf0' },
};
const iconSet: Record<Exclude<Resource['icon'], 'auto' | 'letter'>, LucideIcon> = { link: Link2, globe: Globe, code: Code2, book: BookOpen, graduation: GraduationCap, sparkles: Sparkles, video: Video, music: Music, folder: Folder, calendar: CalendarDays, mail: Mail, chat: MessageCircle, tool: Wrench, star: Star };
const iconNames: Record<Resource['icon'], string> = { auto: 'Automatique', letter: 'Initiale', link: 'Lien', globe: 'Web', code: 'Code', book: 'Cours', graduation: 'École', sparkles: 'IA', video: 'Vidéo', music: 'Musique', folder: 'Dossier', calendar: 'Agenda', mail: 'Mail', chat: 'Discussion', tool: 'Outil', star: 'Favori' };
const collectionLabel = (key: string) => builtIn[key]?.label || key;
const hostname = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };
const validWebUrl = (value: string) => { try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password; } catch { return false; } };
const colorOf = (resource: Resource) => resource.color || builtIn[resource.category]?.color || '#6b7a99';

export function LinkSymbol({ resource, size = 20 }: { resource: Resource; size?: number }) {
  const Icon = resource.icon === 'auto' ? builtIn[resource.category]?.icon || Link2 : resource.icon === 'letter' ? null : iconSet[resource.icon];
  return <span className="resource-symbol" style={{ '--link-color': colorOf(resource) } as CSSProperties}>{Icon ? <Icon size={size} /> : <b>{resource.name.trim().charAt(0).toUpperCase() || '?'}</b>}</span>;
}

function LinkEditor({ value, collections, onClose }: { value: Resource; collections: string[]; onClose: () => void }) {
  const { data, update, toast } = useStore();
  const [draft, setDraft] = useState(value), [deleting, setDeleting] = useState(false), [newCollection, setNewCollection] = useState(!collections.includes(value.category));
  const existing = data.resources.some(r => r.id === value.id);
  const field = <K extends keyof Resource>(key: K, next: Resource[K]) => setDraft(d => ({ ...d, [key]: next }));
  const save = (event: FormEvent) => {
    event.preventDefault();
    const result = resourceSchema.safeParse({ ...draft, name: draft.name.trim(), url: draft.url.trim(), note: draft.note.trim(), category: draft.category.trim() || 'dev' });
    if (!result.success || !validWebUrl(draft.url.trim())) { toast('Ajoute un nom et un lien complet en https://.', true); return; }
    if (!existing && data.resources.length >= 500) { toast('Limite de 500 liens atteinte', true); return; }
    update(prev => ({ ...prev, resources: existing ? prev.resources.map(r => r.id === draft.id ? result.data : r) : [...prev.resources, result.data] })); onClose(); toast(existing ? 'Lien modifié' : 'Lien ajouté');
  };
  if (deleting) return <Modal title="Supprimer ce lien ?" onClose={onClose}><p className="muted">{draft.name}</p><div className="form-actions"><Button onClick={() => setDeleting(false)}>Garder</Button><Button variant="danger" onClick={() => { const gone = data.resources.find(r => r.id === draft.id); update(prev => ({ ...prev, resources: prev.resources.filter(r => r.id !== draft.id) })); onClose(); if (gone) toast('Lien supprimé', false, { label: 'Annuler', run: () => update(prev => prev.resources.some(r => r.id === gone.id) || prev.resources.length >= 500 ? prev : { ...prev, resources: [...prev.resources, gone] }) }); }}>Supprimer</Button></div></Modal>;
  return <Modal title={existing ? 'Modifier le lien' : 'Nouveau lien'} icon={<Link2 size={16} />} onClose={onClose} wide>
    <form onSubmit={save} className="link-editor">
      <div className="link-editor-main">
        <Field label="Nom"><input className="input" required autoFocus value={draft.name} maxLength={80} onChange={e => field('name', e.target.value)} placeholder="Mon outil préféré" /></Field>
        <Field label="Adresse"><input className="input" type="url" required value={draft.url} maxLength={2048} onChange={e => field('url', e.target.value)} placeholder="https://…" /></Field>
        <Field label="Note" hint="Affichée sous le nom, à la place de l’adresse"><input className="input" value={draft.note} maxLength={160} onChange={e => field('note', e.target.value)} placeholder="Ex. : rendu des projets, emploi du temps…" /></Field>
        <Field label="Collection">{newCollection
          ? <div className="link-new-collection"><input className="input" value={draft.category} maxLength={40} onChange={e => field('category', e.target.value)} placeholder="Nom de la collection" aria-label="Nouvelle collection" /><Button onClick={() => { setNewCollection(false); field('category', collections[0] || 'dev'); }}>Choisir</Button></div>
          : <Select label="Collection" value={draft.category} onChange={category => { if (category === '__new') { setNewCollection(true); field('category', ''); } else field('category', category); }} options={[...collections.map(key => ({ value: key, label: collectionLabel(key) })), { value: '__new', label: '+ Nouvelle collection…' }]} />}</Field>
        <label className="settings-switch-row link-favorite"><span><strong>Favori</strong><small>Affiché en haut de la page et dans Focus</small></span><input className="settings-switch" type="checkbox" role="switch" checked={draft.pinned} onChange={e => field('pinned', e.target.checked)} /></label>
      </div>
      <aside className="link-editor-look">
        <div className="link-editor-preview"><LinkSymbol resource={draft} size={22} /><span><strong>{draft.name || 'Nom du lien'}</strong><small>{draft.note || (draft.url ? hostname(draft.url) : 'adresse')}</small></span></div>
        <span className="field-label">Icône</span>
        <div className="link-icon-grid" role="radiogroup" aria-label="Icône">{resourceIcons.map(icon => { const Icon = icon === 'auto' ? builtIn[draft.category]?.icon || Link2 : icon === 'letter' ? null : iconSet[icon]; return <button type="button" key={icon} role="radio" aria-checked={draft.icon === icon} title={iconNames[icon]} aria-label={iconNames[icon]} className={draft.icon === icon ? 'active' : ''} onClick={() => field('icon', icon)}>{Icon ? <Icon size={16} /> : <b>{draft.name.trim().charAt(0).toUpperCase() || 'A'}</b>}{icon === 'auto' && <i>auto</i>}</button>; })}</div>
        <div className="link-color-row"><span className="field-label">Couleur</span><ColorPicker label="Couleur du lien" value={draft.color} onChange={color => field('color', color)} allowNone compact /></div>
      </aside>
      <div className="form-actions link-editor-actions">{existing && <IconButton label="Supprimer le lien" onClick={() => setDeleting(true)}><Trash2 size={17} /></IconButton>}<span className="spacer" /><Button onClick={onClose}>Annuler</Button><Button type="submit" variant="primary">Enregistrer</Button></div>
    </form>
  </Modal>;
}

export function Resources() {
  const { data, update, toast } = useStore();
  const [editing, setEditing] = useState<Resource | null>(null), [search, setSearch] = useState(''), [deleting, setDeleting] = useState<Resource | null>(null);
  const { open: openMenu, menu } = useContextMenu();
  const view = data.settings.linksView;
  const collections = useMemo(() => { const used = [...new Set(data.resources.map(r => r.category))]; return [...Object.keys(builtIn), ...used.filter(key => !builtIn[key]).sort((a, b) => a.localeCompare(b, 'fr'))]; }, [data.resources]);
  const query = search.trim().toLocaleLowerCase('fr');
  const resources = data.resources.filter(r => `${r.name} ${r.url} ${r.note} ${collectionLabel(r.category)}`.toLocaleLowerCase('fr').includes(query));
  const pinned = resources.filter(r => r.pinned);
  const blank = (category = collections[0]): Resource => ({ id: uid(), name: '', url: '', category, color: '', icon: 'auto', note: '', pinned: false });
  const open = (resource: Resource) => void openLink(resource.url).catch(e => toast(errorText(e), true));
  const toggle = (resource: Resource) => update(prev => ({ ...prev, resources: prev.resources.map(r => r.id === resource.id ? { ...r, pinned: !r.pinned } : r) }));
  const linkMenu = (resource: Resource, event: Parameters<typeof openMenu>[0]) => {
    const items: MenuEntry[] = [
      { label: 'Ouvrir', icon: <ExternalLink size={14} />, onSelect: () => open(resource) },
      { label: 'Copier l’adresse', icon: <Copy size={14} />, onSelect: () => { void navigator.clipboard.writeText(resource.url).then(() => toast('Adresse copiée')).catch(() => toast('Copie impossible', true)); } },
      { label: 'Modifier…', icon: <Pencil size={14} />, onSelect: () => setEditing(resource) },
      { label: resource.pinned ? 'Retirer des favoris' : 'Ajouter aux favoris', icon: <Star size={14} />, onSelect: () => toggle(resource) },
      'separator', { heading: 'Collection' },
      ...collections.map(key => ({ label: collectionLabel(key), checked: resource.category === key, onSelect: () => update(prev => ({ ...prev, resources: prev.resources.map(r => r.id === resource.id ? { ...r, category: key } : r) })) })),
      'separator',
      { label: 'Supprimer…', icon: <Trash2 size={14} />, danger: true, hint: 'Suppr', onSelect: () => setDeleting(resource) },
    ];
    openMenu(event, items);
  };
  const card = (resource: Resource) => <article className="resource-card panel" key={resource.id} onContextMenu={event => linkMenu(resource, event)} onKeyDown={event => { if (event.key === 'Delete') { event.preventDefault(); setDeleting(resource); } }}>
    <button className="resource-open" onClick={() => open(resource)} title={resource.url}><LinkSymbol resource={resource} /><span className="resource-text"><strong>{resource.name}</strong><small>{resource.note || hostname(resource.url)}</small></span><ExternalLink size={13} className="resource-external" /></button>
    <IconButton label={resource.pinned ? `Retirer ${resource.name} des favoris` : `Ajouter ${resource.name} aux favoris`} className={`resource-star ${resource.pinned ? 'on' : ''}`} onClick={() => toggle(resource)}><Star size={14} fill={resource.pinned ? 'currentColor' : 'none'} /></IconButton>
    <IconButton label={`Modifier ${resource.name}`} onClick={() => setEditing(resource)}><Pencil size={14} /></IconButton>
    <IconButton label={`Supprimer ${resource.name}`} className="resource-delete" onClick={() => setDeleting(resource)}><Trash2 size={14} /></IconButton>
  </article>;
  return <section className="workspace-page links-page">
    <div className="page-head"><h1>Ressources</h1><Button variant="primary" onClick={() => setEditing(blank())}><Plus size={17} />Ajouter un lien</Button></div>
    <div className="links-toolbar"><div className="resource-search"><Search size={17} /><input aria-label="Rechercher un lien" placeholder="Rechercher un lien…" value={search} onChange={e => setSearch(e.target.value)} /></div>
      <div className="segmented links-view" role="radiogroup" aria-label="Affichage des liens">{([['grid', 'Grille', LayoutGrid], ['list', 'Liste', List]] as const).map(([key, label, Icon]) => <button key={key} type="button" role="radio" aria-checked={view === key} className={view === key ? 'active' : ''} onClick={() => update(prev => ({ ...prev, settings: { ...prev.settings, linksView: key } }))}><Icon size={14} />{label}</button>)}</div></div>
    <div className={`resource-collections view-${view}`}>
      {!!pinned.length && <section className="resource-collection collection-favorites"><div className="resource-collection-head"><span><Star size={17} />Favoris</span><small>{pinned.length}</small></div><div className="resource-grid">{pinned.map(card)}</div></section>}
      {collections.map(category => { const items = resources.filter(r => r.category === category); if (!items.length && (query || !builtIn[category])) return null; const Icon = builtIn[category]?.icon || Folder; return <section key={category} className="resource-collection"><div className="resource-collection-head"><span><Icon size={17} />{collectionLabel(category)}</span><small>{items.length}</small><IconButton label={`Ajouter un lien : ${collectionLabel(category)}`} onClick={() => setEditing(blank(category))}><Plus size={15} /></IconButton></div><div className="resource-grid">{items.map(card)}{!items.length && <button className="resource-add" onClick={() => setEditing(blank(category))}><Plus size={17} />Ajouter un lien</button>}</div></section>; })}
      {query && !resources.length && <p className="muted">Aucun lien ne correspond à « {search} ».</p>}
    </div>
    {editing && <LinkEditor value={editing} collections={collections} onClose={() => setEditing(null)} />}
    {menu}
    {deleting && <Confirm title="Supprimer ce lien ?" onClose={() => setDeleting(null)} onConfirm={() => { const gone = deleting; update(prev => ({ ...prev, resources: prev.resources.filter(r => r.id !== gone.id) })); toast('Lien supprimé', false, { label: 'Annuler', run: () => update(prev => prev.resources.some(r => r.id === gone.id) || prev.resources.length >= 500 ? prev : { ...prev, resources: [...prev.resources, gone] }) }); setDeleting(null); }}>« {deleting.name} » sera retiré de tes ressources.</Confirm>}
  </section>;
}
