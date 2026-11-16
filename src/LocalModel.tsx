// Set-up of a local model: the llama-server engine found on this computer and the model files it can run.
import { useEffect, useRef, useState } from 'react';
import { Check, Cpu, Download, ExternalLink, FolderOpen, HardDrive, LoaderCircle, Power, RefreshCw, Trash2, X } from 'lucide-react';
import { errorText, localCancelDownload, localChooseServer, localDeleteModel, localDownload, localLinks, localModels, localOpenModels, localStatus, localStop, native, openLink } from './bridge';
import type { LocalStatus } from './bridge';
import { useStore } from './store';
import { Button, IconButton } from './ui';

const gigabytes = (bytes: number) => `${(bytes / 1e9).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Go`;
export function LocalModelPanel({ model, onModel, disabled = false }: { model: string; onModel: (name: string) => void; disabled?: boolean }) {
  const { toast } = useStore();
  const [status, setStatus] = useState<LocalStatus | null>(null), [error, setError] = useState(''), [removing, setRemoving] = useState('');
  const alive = useRef(true), chosen = useRef(model); chosen.current = model;
  const refresh = () => native ? localStatus().then(value => { if (!alive.current) return value; setStatus(value); setError(''); return value; }).catch(e => { if (alive.current) setError(errorText(e)); return null; }) : Promise.resolve(null);
  useEffect(() => { alive.current = true; void refresh().then(value => { if (value && !chosen.current && value.models.length) onModel(value.models[0].name); }); return () => { alive.current = false; }; }, []);
  const downloading = status?.download ?? null;
  // Progress is read from the app once a second, so it survives closing and reopening this window.
  useEffect(() => { if (!downloading) return; const interval = setInterval(() => { void refresh(); }, 1000); return () => clearInterval(interval); }, [!!downloading]);
  const open = (url: string) => { void openLink(url).catch(e => toast(errorText(e), true)); };
  const start = (file: string) => {
    setStatus(value => value && { ...value, download: { name: file, received: 0, total: 0 } });
    void localDownload(file).then(() => { toast('Modèle téléchargé'); if (!chosen.current) onModel(file); }).catch(e => toast(errorText(e), true)).finally(() => { void refresh(); });
  };
  const remove = (name: string) => { void localDeleteModel(name).then(() => { toast('Modèle supprimé'); if (chosen.current === name) onModel(''); }).catch(e => toast(errorText(e), true)).finally(() => { setRemoving(''); void refresh(); }); };
  if (!native) return <div className="local-panel"><p className="agent-hint">Le modèle local fonctionne dans l’application de bureau.</p></div>;
  const installed = status?.models ?? [], offered = localModels.filter(item => !installed.some(file => file.name === item.file));
  return <div className="local-panel">
    <section className={`local-row ${status?.server ? 'is-ready' : status ? 'is-missing' : ''}`}>
      <span className="local-row-icon"><Cpu size={17} /></span>
      <div><strong>Moteur · llama-server</strong>
        {!status ? <small><LoaderCircle size={12} className="agent-spin" /> Vérification…</small>
          : status.server ? <small className="ok" title={status.server}><Check size={12} /> Trouvé{status.version ? ` · version ${status.version}` : ''}</small>
          : <small>Introuvable sur cet ordinateur. Installe llama.cpp (sous Windows : <code>winget install ggml.llamacpp</code>, ou l’archive PrismML recommandée pour Bonsai), puis clique sur « Vérifier ».</small>}
      </div>
      <div className="local-row-actions">
        {status && !status.server && <Button onClick={() => open(localLinks.engine)}><ExternalLink size={14} />Télécharger llama.cpp</Button>}
        <Button variant="ghost" disabled={disabled} onClick={() => { void localChooseServer().then(path => { if (path) { toast('Moteur enregistré'); void refresh(); } }).catch(e => toast(errorText(e), true)); }}>{status?.server ? 'Changer…' : 'Choisir le fichier…'}</Button>
        <IconButton label="Vérifier le moteur et les modèles" onClick={() => { void refresh(); }}><RefreshCw size={15} /></IconButton>
      </div>
    </section>
    <section className="local-models" role="radiogroup" aria-label="Modèle local">
      <div className="local-models-head"><strong><HardDrive size={15} /> Modèles sur cet ordinateur</strong><button type="button" className="text-link" onClick={() => { void localOpenModels().catch(e => toast(errorText(e), true)); }}><FolderOpen size={13} /> Ouvrir le dossier</button></div>
      {installed.map(file => { const known = localModels.find(item => item.file === file.name), loaded = status?.running === file.name; return <div key={file.name} className={`local-model ${model === file.name ? 'selected' : ''}`}>
        <button type="button" role="radio" aria-checked={model === file.name} disabled={disabled} onClick={() => onModel(file.name)}><i aria-hidden="true" /><span><strong>{known?.name ?? file.name.replace(/\.gguf$/, '')}</strong><small>{gigabytes(file.size)}{loaded ? ' · chargé en mémoire' : ''}</small></span></button>
        {loaded && <IconButton label="Décharger le modèle de la mémoire" onClick={() => { void localStop().then(() => refresh()); }}><Power size={14} /></IconButton>}
        {removing === file.name ? <><Button variant="danger" onClick={() => remove(file.name)}>Supprimer</Button><Button variant="ghost" onClick={() => setRemoving('')}>Garder</Button></> : <IconButton label={`Supprimer le modèle ${file.name}`} disabled={disabled} onClick={() => setRemoving(file.name)}><Trash2 size={14} /></IconButton>}
      </div>; })}
      {offered.map(item => { const active = downloading?.name === item.file, percent = active && downloading.total ? Math.min(100, downloading.received / downloading.total * 100) : 0; return <div key={item.file} className={`local-model is-offered ${active ? 'is-downloading' : ''}`}>
        <div className="local-model-info"><span><strong>{item.name}</strong><small>{active ? `${gigabytes(downloading.received)} sur ${gigabytes(downloading.total || item.size)}` : item.detail}</small></span>{active && <div className="local-progress" role="progressbar" aria-label={`Téléchargement de ${item.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)}><span style={{ width: `${percent}%` }} /></div>}</div>
        {active ? <Button variant="ghost" onClick={() => { void localCancelDownload(); }}><X size={14} />Interrompre</Button> : <Button disabled={!!downloading || disabled} onClick={() => start(item.file)}><Download size={14} />Télécharger</Button>}
      </div>; })}
      {!installed.length && !offered.length && <p className="agent-hint">Aucun modèle.</p>}
      <p className="agent-hint">Téléchargé depuis <a href={localLinks.model} onClick={event => { event.preventDefault(); open(localLinks.model); }}>Hugging Face</a>, une seule fois. Tu peux aussi déposer un fichier <code>.gguf</code> dans le dossier. Le modèle se charge au premier message et se décharge après 10 minutes sans activité.</p>
    </section>
    {error && <p className="agent-error" role="alert">{error}</p>}
  </div>;
}
