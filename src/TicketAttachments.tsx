import { useRef, useState } from 'react';
import { Download, ExternalLink, File, FileArchive, FileCode2, FileImage, FileText, Link2, Paperclip, Plus, Trash2, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { now, uid } from './model';
import type { Ticket } from './model';
import { Button, IconButton, Modal } from './ui';
import { errorText, exportAttachment, native, openAttachment, openLink, pickAttachments } from './bridge';
import { useStore } from './store';

type Attachment = Ticket['attachments'][number];
const WEB_LIMIT = 1024 * 1024;
export const sizeLabel = (bytes: number) => bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1).replace('.', ',')} Mo` : bytes >= 1024 ? `${Math.round(bytes / 1024)} Ko` : `${bytes} o`;
const extension = (name: string) => name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
const isImage = (item: Attachment) => /^(png|jpe?g|gif|webp|bmp)$/.test(extension(item.name));
function iconFor(item: Attachment): LucideIcon {
  if (item.kind === 'link') return Link2;
  const ext = extension(item.name);
  if (/^(png|jpe?g|gif|webp|svg|bmp)$/.test(ext)) return FileImage;
  if (/^(zip|rar|7z|tar|gz|xz)$/.test(ext)) return FileArchive;
  if (/^(c|h|cpp|hpp|py|js|ts|tsx|jsx|rs|java|go|sh|json|html|css|md|yml|yaml|toml|sql)$/.test(ext)) return FileCode2;
  if (/^(pdf|txt|doc|docx|odt|rtf|ppt|pptx|xls|xlsx|csv)$/.test(ext)) return FileText;
  return File;
}
function host(url: string) { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } }
function download(item: Attachment) { const link = document.createElement('a'); link.href = item.data; link.download = item.name; link.click(); }

export function TicketAttachments({ value, onChange, onAdded }: { value: Attachment[]; onChange: (next: Attachment[]) => void; onAdded: (stored: string[]) => void }) {
  const { toast } = useStore();
  const input = useRef<HTMLInputElement>(null), [linking, setLinking] = useState(false), [url, setUrl] = useState(''), [label, setLabel] = useState(''), [preview, setPreview] = useState<Attachment | null>(null);
  const full = value.length >= 30;
  const addFiles = async () => {
    if (full) { toast('30 pièces jointes maximum par ticket', true); return; }
    if (!native) { input.current?.click(); return; }
    try {
      const files = await pickAttachments(); if (!files?.length) return;
      onAdded(files.map(file => file.stored));
      onChange([...value, ...files.map(file => ({ id: uid(), kind: 'file' as const, name: file.name.slice(0, 200), size: file.size, type: '', stored: file.stored, url: '', data: '', at: now() }))].slice(0, 30));
    } catch (error) { toast(errorText(error), true); }
  };
  const addBrowserFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const next: Attachment[] = [];
    for (const file of Array.from(files).slice(0, 30 - value.length)) {
      if (file.size > WEB_LIMIT) { toast(`${file.name} : 1 Mo maximum dans l’aperçu web (100 Mo dans l’application de bureau)`, true); continue; }
      const data = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('Fichier illisible')); reader.readAsDataURL(file); });
      next.push({ id: uid(), kind: 'file', name: file.name.slice(0, 200) || 'fichier', size: file.size, type: file.type.slice(0, 120), stored: '', url: '', data, at: now() });
    }
    if (next.length) onChange([...value, ...next]);
  };
  const addLink = () => {
    try {
      const parsed = new URL(url.trim());
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error('Utilise un lien complet en https://');
      onChange([...value, { id: uid(), kind: 'link', name: (label.trim() || host(parsed.href)).slice(0, 200), size: 0, type: '', stored: '', url: parsed.href, data: '', at: now() }]);
      setUrl(''); setLabel(''); setLinking(false);
    } catch (error) { toast(error instanceof TypeError ? 'Lien invalide' : errorText(error), true); }
  };
  const open = (item: Attachment) => {
    if (item.kind === 'link') { void openLink(item.url).catch(error => toast(errorText(error), true)); return; }
    if (item.stored && native) { void openAttachment(item.stored).catch(error => toast(errorText(error), true)); return; }
    if (item.data) { if (isImage(item)) setPreview(item); else download(item); return; }
    toast('Ce fichier est disponible dans l’application de bureau', true);
  };
  const save = (item: Attachment) => {
    if (item.stored && native) { void exportAttachment(item.stored, item.name).then(saved => { if (saved) toast('Fichier enregistré'); }).catch(error => toast(errorText(error), true)); return; }
    if (item.data) download(item);
  };
  return <>
    <div className="tb-attachment-list">{value.map(item => { const Icon = iconFor(item); return <div className={`tb-attachment kind-${item.kind}`} key={item.id}>
      <button type="button" className="tb-attachment-open" onClick={() => open(item)} title={item.kind === 'link' ? item.url : `Ouvrir ${item.name}`}>
        {item.data && isImage(item) ? <img src={item.data} alt="" /> : <span className="tb-attachment-icon"><Icon size={16} /></span>}
        <span className="tb-attachment-text"><strong>{item.name}</strong><small>{item.kind === 'link' ? host(item.url) : sizeLabel(item.size)}</small></span>
      </button>
      {item.kind === 'link' ? <IconButton label={`Ouvrir ${item.name}`} onClick={() => open(item)}><ExternalLink size={14} /></IconButton> : <IconButton label={`Enregistrer ${item.name}`} onClick={() => save(item)}><Download size={14} /></IconButton>}
      <IconButton label={`Retirer ${item.name}`} onClick={() => onChange(value.filter(entry => entry.id !== item.id))}><Trash2 size={14} /></IconButton>
    </div>; })}{!value.length && <p className="tb-attachment-empty"><Paperclip size={14} />Aucun fichier ni lien pour l’instant.</p>}</div>
    {linking ? <div className="tb-attachment-link-form"><input className="input" autoFocus type="url" placeholder="https://…" aria-label="Adresse du lien" value={url} maxLength={2048} onChange={event => setUrl(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); addLink(); } if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setLinking(false); } }} /><input className="input" placeholder="Nom (facultatif)" aria-label="Nom du lien" value={label} maxLength={200} onChange={event => setLabel(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); addLink(); } }} /><Button variant="primary" onClick={addLink} disabled={!url.trim()}>Ajouter</Button><IconButton label="Annuler" onClick={() => setLinking(false)}><X size={15} /></IconButton></div>
      : <div className="tb-attachment-actions"><Button onClick={() => void addFiles()} disabled={full}><Plus size={14} />Fichier</Button><Button onClick={() => setLinking(true)} disabled={full}><Link2 size={14} />Lien</Button><small>{native ? 'Les fichiers sont copiés dans le dossier d’EpiDesk (100 Mo max.)' : 'Aperçu web : 1 Mo par fichier'}</small></div>}
    <input ref={input} hidden type="file" multiple aria-label="Fichiers à joindre" onChange={event => { const files = event.target.files; void addBrowserFiles(files).finally(() => { event.target.value = ''; }); }} />
    {preview && <Modal title={preview.name} onClose={() => setPreview(null)} wide><img className="tb-attachment-preview" src={preview.data} alt={preview.name} /></Modal>}
  </>;
}
