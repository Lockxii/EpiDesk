import {useSidebarResize} from './SidebarResize';
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import type { ReactNode } from 'react';
import { Check, ChevronDown, ExternalLink, Folder, FolderPlus, Globe, KeyRound, LayoutGrid, LoaderCircle, LogIn, MessageSquare, PenLine, Plus, RefreshCw, Settings2, SquareTerminal, Trash2, Unplug, UserRound, Wrench, X } from 'lucide-react';
import { agentSchema, providerInfo, uid } from './model';
import type { Agent, Effort } from './model';
import { accountLogin, accountProviders, accountStatus, accountTools, deleteAgentKey, errorText, fetchModels, keyStatus, localStatus, native, openLink, pickFolder, setAgentKey, usesAccount } from './bridge';
import type { AccountStatus } from './bridge';
import { clearChatError, sendChatMessage, sharedContext, stopChat, useChats } from './chat';
import type { Mention } from './mentions';
import { knowsWorkspace } from './chat-context';
import { effortChoices, effortOf, supportsTools, usesCommands, usesTools, usesWeb } from './tools';
import { agentEffort, Composer, EffortSlider, NEW_AGENT, ProviderMark, Transcript } from './ChatParts';
import { LocalModelPanel } from './LocalModel';
import { useStore } from './store';
import { Badge, Button, Field, IconButton, Modal, Select } from './ui';
import './agents.css';

const providers = Object.keys(providerInfo) as Agent['provider'][];
const supportsAccount = (provider: Agent['provider']) => (accountProviders as readonly string[]).includes(provider);
const defaultName = (provider: Agent['provider']) => provider === 'local' ? 'Bonsai' : providerInfo[provider].name;
const providerHint: Record<Agent['provider'], string> = { openai: 'Ton compte ChatGPT ou une clé API', anthropic: 'Ton compte Claude ou une clé API', gemini: 'Ton compte Google ou une clé API', ollama: 'Modèles locaux', compatible: 'LM Studio, Mistral…', local: 'Bonsai sur ton ordinateur, hors ligne' };
/** What each reasoning level costs with the local model (measured on Bonsai: about 60 tokens per second). */
const effortHints: Record<Effort | 'auto', string> = { auto: 'Le fournisseur décide.', off: 'Répond tout de suite, sans raisonner.', low: 'Quelques secondes de raisonnement.', medium: 'Une vingtaine de secondes de raisonnement.', high: 'Jusqu’à une minute de raisonnement.', max: 'Raisonne sans limite : parfois plusieurs minutes.' };
/** One line of the access list: what the agent may do, and its switch. The switch keeps a full name for screen readers. */
function AccessRow({ icon, title, text, label, checked, disabled, onChange }: { icon: ReactNode; title: string; text: string; label: string; checked: boolean; disabled: boolean; onChange: (value: boolean) => void }) {
  return <label className="agent-access-row"><span className="agent-access-icon">{icon}</span><span className="agent-access-text"><strong>{title}</strong><small>{text}</small></span><input className="settings-switch" type="checkbox" role="switch" aria-label={label} checked={checked} onChange={event => onChange(event.target.checked)} disabled={disabled} /></label>;
}
export function createAgent(provider: Agent['provider'] = 'openai'): Agent {
  return { id: uid(), provider, name: defaultName(provider), endpoint: providerInfo[provider].endpoint, model: '', color: providerInfo[provider].color, connection: supportsAccount(provider) ? 'account' : 'api', thinking: false, folders: [], autoWrite: false, system: 'Tu es un mentor informatique. Réponds en français, de manière claire et concise. Aide-moi à comprendre, construire et déboguer mes projets.' };
}

// Sign-in with the user's own subscription through the official tool (Codex, Claude Code, Gemini CLI).
function AccountPanel({ provider }: { provider: Agent['provider'] }) {
  const { toast } = useStore();
  const info = accountTools[provider as keyof typeof accountTools];
  const [status, setStatus] = useState<AccountStatus | null>(null), [checking, setChecking] = useState(false), [error, setError] = useState('');
  const check = () => { if (!native) return; setChecking(true); setError(''); void accountStatus(provider).then(setStatus).catch(e => setError(errorText(e))).finally(() => setChecking(false)); };
  useEffect(check, [provider]);
  const login = () => { void accountLogin(provider).then(() => toast('Termine la connexion dans la fenêtre ouverte, puis clique sur « Vérifier »')).catch(e => toast(errorText(e), true)); };
  const state = !native ? 'web' : checking && !status ? 'checking' : !status ? 'unknown' : !status.installed ? 'missing' : status.logged_in === false ? 'signed-out' : status.logged_in ? 'ready' : 'unknown';
  return <div className={`agent-account state-${state}`}>
    <div className="agent-account-head"><span className="agent-account-icon"><UserRound size={18} /></span><div><strong>Connexion avec {info.account}</strong><small>Via {info.tool}, l’outil officiel : la connexion se fait chez {provider === 'openai' ? 'OpenAI' : provider === 'anthropic' ? 'Anthropic' : 'Google'}, EpiDesk ne voit jamais ton mot de passe ni ton jeton.</small></div></div>
    <div className="agent-account-status" role="status">
      {state === 'web' && <span>Disponible dans l’application de bureau.</span>}
      {state === 'checking' && <span><LoaderCircle size={14} className="agent-spin" /> Vérification…</span>}
      {state === 'missing' && <span>{info.tool} n’est pas installé sur cet ordinateur.</span>}
      {state === 'signed-out' && <span>{info.tool} {status?.version} est installé, mais pas connecté à ton compte.</span>}
      {state === 'ready' && <span className="ok"><Check size={14} /> Connecté{status?.detail ? ` · ${status.detail}` : ''}{status?.version ? ` · ${status.version}` : ''}</span>}
      {state === 'unknown' && status?.installed && <span>{info.tool} {status.version} est installé. Connecte-toi si ce n’est pas déjà fait.</span>}
      {error && <span className="err">{error}</span>}
    </div>
    <div className="agent-account-actions">
      {state === 'missing' ? <Button onClick={() => { void openLink(info.install).catch(e => toast(errorText(e), true)); }}><ExternalLink size={14} />Installer {info.tool}</Button>
        : <Button onClick={login} disabled={!native || !status?.installed}><LogIn size={14} />{state === 'ready' ? 'Changer de compte' : 'Se connecter'}</Button>}
      <Button variant="ghost" onClick={check} disabled={!native || checking}><RefreshCw size={14} />Vérifier</Button>
    </div>
  </div>;
}

function validateEndpoint(agent: Agent) {
  const url = new URL(agent.endpoint);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) throw new Error('HTTPS requis, sauf pour un serveur local.');
  if (url.username || url.password || url.search || url.hash) throw new Error('Retire les identifiants et paramètres de l’adresse API.');
  const official: Partial<Record<Agent['provider'], string>> = { openai: 'api.openai.com', anthropic: 'api.anthropic.com', gemini: 'generativelanguage.googleapis.com' };
  if (official[agent.provider] && url.hostname !== official[agent.provider]) throw new Error('Pour un autre serveur, choisis « Compatible ».');
}

function AgentEditor({ initial, onClose, onSaved }: { initial: Agent; onClose: () => void; onSaved: (agent: Agent) => void }) {
  const { data, update, toast } = useStore();
  const existing = data.agents.some(a => a.id === initial.id);
  const [draft, setDraft] = useState(initial), [key, setKey] = useState(''), [hasKey, setHasKey] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [models, setModels] = useState<string[]>([]), [showAdvanced, setShowAdvanced] = useState(false);
  const [removeKey, setRemoveKey] = useState(false);
  const isLocal = draft.provider === 'local';
  const bindingChanged = initial.provider !== draft.provider || initial.endpoint.replace(/\/+$/, '') !== draft.endpoint.replace(/\/+$/, '');
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    let active = true;
    setHasKey(false);
    if (existing && !bindingChanged && initial.provider !== 'local') void keyStatus(initial).then(value => { if (active) setHasKey(value); }).catch(() => {});
    return () => { active = false; };
  }, [existing, initial, bindingChanged]);
  function changeProvider(provider: Agent['provider']) {
    const info = providerInfo[provider];
    setDraft(a => ({ ...a, provider, endpoint: info.endpoint, model: '', color: info.color, workspace: undefined, tools: undefined, effort: undefined, thinking: false, web: undefined, commands: undefined, connection: supportsAccount(provider) ? a.connection : 'api', name: providers.some(p => defaultName(p) === a.name) ? defaultName(provider) : a.name }));
    setModels([]); setError(''); setKey('');
  }
  const account = draft.connection === 'account' && supportsAccount(draft.provider);
  const shape = { ...draft, connection: account ? 'account' as const : 'api' as const }, efforts = effortChoices(shape), canUseTools = supportsTools(shape);
  function parseDraft() { const parsed = agentSchema.parse({ ...draft, name: draft.name.trim(), endpoint: isLocal ? providerInfo.local.endpoint : draft.endpoint.trim().replace(/\/+$/, ''), model: draft.model.trim(), connection: account ? 'account' : 'api' }); if (!account && !isLocal) validateEndpoint(parsed); return parsed; }
  async function loadModels() {
    setBusy(true); setError('');
    try {
      const agent = parseDraft();
      if (key.trim()) { await setAgentKey(agent, key.trim()); setHasKey(true); setKey(''); }
      const list = await fetchModels(agent);
      if (alive.current) { setModels(list); if (!agent.model && list.length === 1) setDraft(d => ({ ...d, model: list[0] })); toast(`${list.length} modèle${list.length > 1 ? 's' : ''} disponible${list.length > 1 ? 's' : ''}`); }
    } catch (e) { if (alive.current) setError(errorText(e)); }
    finally { if (alive.current) setBusy(false); }
  }
  async function save(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const agent = parseDraft();
      if (!existing && data.agents.length >= 100) throw new Error('Limite de 100 agents atteinte.');
      if (!account && !isLocal && key.trim()) await setAgentKey(agent, key.trim());
      if (existing && bindingChanged) await deleteAgentKey(initial);
      update(prev => ({ ...prev, agents: existing ? prev.agents.map(a => a.id === agent.id ? agent : a) : [...prev.agents, agent] }));
      toast(existing ? 'Agent mis à jour' : 'Agent ajouté'); onSaved(agent); onClose();
    } catch (e) { setError(errorText(e)); }
    finally { if (alive.current) setBusy(false); }
  }
  async function forgetKey() {
    setBusy(true);
    try { await deleteAgentKey(bindingChanged ? draft : initial); setHasKey(false); setRemoveKey(false); toast('Clé retirée du coffre'); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }
  return <Modal title={existing ? 'Configurer l’agent' : 'Nouvel agent'} onClose={() => { if (!busy) onClose(); }} wide>
    <form className="agent-editor" onSubmit={save}>
      <section className="agent-section"><h3>Modèle</h3>
        <div className="agent-provider-picker" role="group" aria-label="Fournisseur">
          {providers.map(provider => <button type="button" className={draft.provider === provider ? 'selected' : ''} key={provider} disabled={busy} onClick={() => changeProvider(provider)} aria-pressed={draft.provider === provider}>
            <ProviderMark provider={provider} size={22} />
            <span>{providerInfo[provider].name}</span>
          </button>)}
        </div>
        {supportsAccount(draft.provider) && <div className="agent-connection" role="radiogroup" aria-label="Connexion">{([['account', 'Mon compte', UserRound], ['api', 'Clé API', KeyRound]] as const).map(([value, label, Icon]) => <button type="button" key={value} role="radio" aria-checked={(account ? 'account' : 'api') === value} className={(account ? 'account' : 'api') === value ? 'active' : ''} disabled={busy} onClick={() => { setDraft(a => ({ ...a, connection: value })); setError(''); }}><Icon size={15} />{label}</button>)}</div>}
        {account && <AccountPanel provider={draft.provider} />}
        <div className="form-grid">
          <Field label="Nom"><input className="input" value={draft.name} onChange={e => setDraft(a => ({ ...a, name: e.target.value }))} required maxLength={60} autoFocus disabled={busy}/></Field>
          {!isLocal && <Field label="Modèle"><input className="input" value={draft.model} onChange={e => setDraft(a => ({ ...a, model: e.target.value }))} placeholder={account ? 'Par défaut (laisser vide)' : 'Identifiant du modèle'} maxLength={150} disabled={busy}/><>{models.length > 0 && <Select label="Modèles disponibles" value={draft.model} options={[{ value: '', label: 'Choisir un modèle' }, ...models.map(model => ({ value: model, label: model }))]} onChange={model => setDraft(a => ({ ...a, model }))} disabled={busy}/>}</></Field>}
        </div>
        {isLocal && <LocalModelPanel model={draft.model} onModel={model => setDraft(a => ({ ...a, model }))} disabled={busy} />}
        {!account && !isLocal && <><Field label="Adresse API"><input className="input agent-mono-input" type="url" required value={draft.endpoint} onChange={e => { setDraft(a => ({ ...a, endpoint: e.target.value })); setModels([]); }} disabled={busy} maxLength={2048}/></Field>
        <Field label="Clé API" hint={draft.provider === 'ollama' ? 'Facultative pour un modèle local.' : 'L’API est distincte de ton abonnement web.'}>
          <div className="agent-key-row"><KeyRound size={17}/><input className="input" type="password" autoComplete="off" spellCheck={false} placeholder={hasKey ? 'Clé enregistrée · laisser vide pour la garder' : 'Clé API'} value={key} onChange={e => { setKey(e.target.value); setModels([]); }} maxLength={4096} disabled={busy}/>{hasKey && <IconButton label="Retirer la clé API" disabled={busy} onClick={() => setRemoveKey(true)}><Trash2 size={16}/></IconButton>}</div>
        </Field>
        <div className="agent-model-actions"><Button type="button" variant="secondary" disabled={busy || !native} onClick={() => { void loadModels(); }}>{busy ? <LoaderCircle className="agent-spin" size={15}/> : <Unplug size={15}/>} {key.trim() ? 'Sauver la clé & charger les modèles' : 'Charger les modèles'}</Button>{models.length > 0 && <Badge tone="green"><Check size={12}/> API vérifiée</Badge>}</div>
        {!native && <p className="agent-hint">Les connexions API sont disponibles dans l’app de bureau.</p>}</>}
      </section>
      {efforts.length > 0 && <section className="agent-section"><h3>Réflexion</h3>
        <div className="agent-effort-row"><EffortSlider wide value={effortOf(draft)} choices={efforts} disabled={busy} onChange={level => setDraft(a => ({ ...a, effort: level === 'auto' ? undefined : level, thinking: level !== 'off' && level !== 'auto' }))} /><span>{isLocal ? effortHints[effortOf(draft)] : effortOf(draft) === 'auto' ? 'Le fournisseur décide.' : 'Niveau d’effort envoyé au fournisseur ; repasse sur Auto si le modèle le refuse.'}</span></div>
      </section>}
      <section className="agent-section"><h3>Accès</h3>
        <div className="agent-access">
          <AccessRow icon={<LayoutGrid size={15} />} title="Espace EpiDesk" text="Voit tes projets, tickets, agenda et notes" label="Connaît mon espace EpiDesk" checked={knowsWorkspace(draft)} disabled={busy} onChange={value => setDraft(a => ({ ...a, workspace: value }))} />
          {canUseTools && <AccessRow icon={<Wrench size={15} />} title="Outils" text="Agit dans EpiDesk et sur tes fichiers, selon le mode et les permissions choisis sous le message" label="Peut agir avec des outils" checked={usesTools(draft)} disabled={busy} onChange={value => setDraft(a => ({ ...a, tools: value }))} />}
          {canUseTools && usesTools(draft) && <>
            <AccessRow icon={<Globe size={15} />} title="Internet" text="Cherche sur le web et lit des pages" label="Recherche sur internet" checked={usesWeb(draft)} disabled={busy} onChange={value => setDraft(a => ({ ...a, web: value }))} />
            <AccessRow icon={<SquareTerminal size={15} />} title="Commandes" text="Compile, teste, utilise git : chaque commande attend ton accord, sauf permission ou mode Yolo" label="Lancer des commandes" checked={usesCommands(draft)} disabled={busy} onChange={value => setDraft(a => ({ ...a, commands: value }))} />
            <AccessRow icon={<PenLine size={15} />} title="Écriture directe" text="Modifie les fichiers de tes projets sans demander ; l’ancienne version est gardée" label="Modifier les fichiers sans demander" checked={draft.autoWrite} disabled={busy} onChange={value => setDraft(a => ({ ...a, autoWrite: value }))} />
            <div className="agent-folders"><div className="agent-folders-head"><strong><Folder size={14} /> Dossiers accessibles</strong><Button variant="ghost" disabled={busy || !native || draft.folders.length >= 10} onClick={() => { void pickFolder().then(path => { if (path) setDraft(a => a.folders.includes(path) ? a : { ...a, folders: [...a.folders, path].slice(0, 10) }); }).catch(e => setError(errorText(e))); }}><FolderPlus size={14} />Ajouter un dossier</Button></div>
              <p className="agent-hint">Toujours accessibles : le dossier Artefacts (Documents/EpiDesk) et le dossier de chaque projet qui en a un.</p>
              {draft.folders.map(folder => <div className="agent-folder" key={folder}><code title={folder}>{folder}</code><IconButton label={`Retirer le dossier ${folder}`} disabled={busy} onClick={() => setDraft(a => ({ ...a, folders: a.folders.filter(item => item !== folder) }))}><X size={14} /></IconButton></div>)}
            </div>
          </>}
        </div>
        <p className="agent-privacy">{isLocal ? `Le modèle tourne sur ton ordinateur. ${canUseTools && usesWeb(draft) ? 'Avec Internet, seules ses recherches web en sortent.' : 'Rien ne quitte l’ordinateur.'}`
          : knowsWorkspace(draft) ? `Tes projets, tickets, agenda et notes sont envoyés à ${providerInfo[draft.provider].name} à chaque message${canUseTools && usesTools(draft) ? ', avec les résultats des outils' : ''}.` : canUseTools && usesTools(draft) ? `Les résultats des outils sont envoyés à ${providerInfo[draft.provider].name}.` : `Seuls tes messages sont envoyés à ${providerInfo[draft.provider].name}.`}</p>
      </section>
      <section className="agent-section">
        <button className="agent-advanced-toggle" type="button" aria-expanded={showAdvanced} onClick={() => setShowAdvanced(v => !v)}><Settings2 size={14}/> Instructions de l’agent <ChevronDown size={14} className={showAdvanced ? 'rotated' : ''}/></button>
        {showAdvanced && <Field label="Instructions"><textarea className="textarea" rows={5} value={draft.system} onChange={e => setDraft(a => ({ ...a, system: e.target.value }))} maxLength={20000} disabled={busy}/></Field>}
      </section>
      {error && <p className="agent-error" role="alert">{error}</p>}
      <div className="form-actions"><Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Annuler</Button><Button type="submit" variant="primary" disabled={busy}>{busy && <LoaderCircle size={15} className="agent-spin"/>} Enregistrer</Button></div>
    </form>
    {removeKey && <div className="agent-inline-confirm" role="alert"><span>Retirer la clé de cet agent ?</span><Button variant="ghost" onClick={() => setRemoveKey(false)} disabled={busy}>Garder</Button><Button variant="danger" onClick={() => { void forgetKey(); }} disabled={busy}>Retirer</Button></div>}
  </Modal>;
}

export function Agents({ open }: { open?: { agentId: string; id: string } }) {
  const sidebar=useSidebarResize('epidesk.agents-sidebar',230);
  const { data, update, toast, current } = useStore(), { running, failures } = useChats();
  const [selectedAgentId, setSelectedAgentId] = useState(data.agents[0]?.id ?? ''), [conversationId, setConversationId] = useState<string | null>(null);
  const [editor, setEditor] = useState<Agent | null>(null), [remove, setRemove] = useState<{ type: 'agent' | 'conversation'; id: string } | null>(null);
  const [text, setText] = useState(''), [projectId, setProjectId] = useState('');
  const [testState, setTestState] = useState<Record<string, 'testing' | 'success' | 'error'>>({});
  const composer = useRef<HTMLTextAreaElement>(null);
  const agent = data.agents.find(a => a.id === selectedAgentId) ?? data.agents[0];
  const conversations = data.conversations.filter(c => c.agentId === agent?.id).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const conversation = data.conversations.find(c => c.id === conversationId && c.agentId === agent?.id);
  const request = agent ? running.get(agent.id) : undefined, isPending = !!request;
  const writing = request && request.conversationId === conversation?.id ? request : undefined;
  const project = data.projects.find(p => p.id === projectId);
  // The search palette can open a precise conversation; the quick chat can ask for a new agent.
  useEffect(() => { if (open?.agentId === NEW_AGENT) setEditor(createAgent()); else if (open && data.agents.some(a => a.id === open.agentId)) { setSelectedAgentId(open.agentId); setConversationId(open.id); setText(''); } }, [open?.agentId, open?.id]);
  function selectAgent(id: string) {
    setSelectedAgentId(id); setText(''); setProjectId('');
    setConversationId(data.conversations.filter(c => c.agentId === id).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.id ?? null);
  }
  function newConversation() { setConversationId(null); setText(''); composer.current?.focus(); }
  async function testConnection(value: Agent) {
    setTestState(s => ({ ...s, [value.id]: 'testing' }));
    try {
      if (usesAccount(value)) { const status = await accountStatus(value.provider); if (!status.installed) throw new Error(`${status.tool} n’est pas installé`); if (status.logged_in === false) throw new Error(`${status.tool} n’est pas connecté à ton compte`); setTestState(s => ({ ...s, [value.id]: 'success' })); toast(`Compte connecté via ${status.tool}`); return; }
      if (value.provider === 'local') { const status = await localStatus(); if (!status.server) throw new Error('llama-server est introuvable : ouvre la configuration de l’agent'); if (!status.models.some(file => file.name === value.model)) throw new Error('Le modèle choisi n’est pas sur cet ordinateur'); setTestState(s => ({ ...s, [value.id]: 'success' })); toast(status.running === value.model ? 'Modèle local chargé' : 'Modèle local prêt à démarrer'); return; }
      const models = await fetchModels(value); setTestState(s => ({ ...s, [value.id]: 'success' })); toast(`API accessible · ${models.length} modèles`); }
    catch (e) { setTestState(s => ({ ...s, [value.id]: 'error' })); toast(errorText(e), true); }
  }
  function send(retry = false, mentions: Mention[] = []) {
    if (!agent || isPending || (!retry && !text.trim())) return;
    if (!agent.model.trim() && !usesAccount(agent)) { setEditor(agent); toast('Choisis un modèle pour cet agent', true); return; }
    const id = sendChatMessage({ agent, conversation, text, context: sharedContext(data, projectId, mentions), retry, data, current, update, toast });
    if (id) { setConversationId(id); if (!retry) setText(''); }
  }
  async function confirmRemove() {
    if (!remove) return;
    if (remove.type === 'conversation') {
      const value = data.conversations.find(c => c.id === remove.id);
      if (!value || running.get(value.agentId)?.conversationId === value.id) return;
      update(prev => ({ ...prev, conversations: prev.conversations.filter(c => c.id !== remove.id) }));
      if (conversationId === remove.id) setConversationId(null);
      clearChatError(remove.id);
      toast('Conversation supprimée', false, { label: 'Annuler', run: () => update(prev => prev.conversations.some(c => c.id === value.id) || !prev.agents.some(a => a.id === value.agentId) || prev.conversations.length >= 1000 ? prev : { ...prev, conversations: [value, ...prev.conversations] }) });
      setRemove(null); return;
    }
    const value = data.agents.find(a => a.id === remove.id);
    if (!value || running.has(value.id)) return;
    try {
      await deleteAgentKey(value);
      update(prev => ({ ...prev, agents: prev.agents.filter(a => a.id !== value.id), conversations: prev.conversations.filter(c => c.agentId !== value.id) }));
      if (selectedAgentId === value.id) { setSelectedAgentId(''); setConversationId(null); }
      toast('Agent supprimé'); setRemove(null);
    } catch (e) { toast(errorText(e), true); }
  }
  const pickAgent = (id: string) => { if (id === NEW_AGENT) setEditor(createAgent()); else selectAgent(id); };
  return <div className="agents-page">
    {!agent ? <div className="agents-empty">
      <h1>Agents</h1>
      <p>Discute avec Bonsai, qui tourne sur ton ordinateur, ou avec un service en ligne.</p>
      <div className="agent-provider-grid">{providers.map(provider => <button className="panel agent-provider-card" key={provider} onClick={() => setEditor(createAgent(provider))} style={{ '--agent-accent': providerInfo[provider].color } as CSSProperties}><div className="agent-provider-card-icon"><ProviderMark provider={provider} size={30} /></div><strong>{providerInfo[provider].name}</strong><span>{providerHint[provider]}</span><Plus size={16}/></button>)}</div>
      <Button variant="primary" onClick={() => setEditor(createAgent())}><Plus size={17}/> Ajouter un agent</Button>
    </div> : <section className="agent-studio" ref={sidebar.container} style={sidebar.style}>
      <aside className="agent-history"><div className="agent-history-head"><span>Conversations</span></div><button className={`agent-new-chat ${!conversation ? 'active' : ''}`} onClick={newConversation}><Plus size={16}/> Nouvelle discussion</button><div className="agent-history-list">{conversations.map(value => <div className={`agent-history-item ${conversation?.id === value.id ? 'selected' : ''}`} key={value.id}><button onClick={() => { setConversationId(value.id); setText(''); }}><MessageSquare size={14}/><span>{value.title || 'Nouvelle discussion'}</span></button><IconButton label={`Supprimer ${value.title || 'la conversation'}`} onClick={() => setRemove({ type: 'conversation', id: value.id })} disabled={running.get(value.agentId)?.conversationId === value.id}><Trash2 size={13}/></IconButton></div>)}</div></aside>
      <div {...sidebar.handle} aria-label="Largeur de la liste des conversations"/>
      <div className="agent-chat"><header className="agent-chat-head"><div className="agent-chat-avatar" style={{ '--agent-accent': agent.color } as CSSProperties}><ProviderMark provider={agent.provider} size={18} /></div><div><strong>{agent.name}</strong><span>{agent.provider === 'local' ? agent.model.replace(/\.gguf$/, '') || 'Modèle à choisir' : agent.model || 'Modèle à choisir'}</span></div><div className="spacer"/><button className={`agent-status-test ${testState[agent.id] ?? ''}`} onClick={() => { void testConnection(agent); }} disabled={testState[agent.id] === 'testing' || isPending} title="Vérifier l’accès sans générer de message">{testState[agent.id] === 'testing' ? <LoaderCircle className="agent-spin" size={13}/> : testState[agent.id] === 'success' ? <Check size={13}/> : <Unplug size={13}/>} {testState[agent.id] === 'success' ? (agent.provider === 'local' ? 'Modèle vérifié' : 'API vérifiée') : 'Vérifier'}</button><IconButton label="Configurer cet agent" onClick={() => setEditor(agent)} disabled={isPending}><Settings2 size={17}/></IconButton><IconButton label="Supprimer cet agent" onClick={() => setRemove({ type: 'agent', id: agent.id })} disabled={isPending}><Trash2 size={16}/></IconButton></header>
        <Transcript agent={agent} conversation={conversation} pending={writing} busy={isPending} failure={conversation ? failures.get(conversation.id) : undefined} onRetry={() => send(true)} reduceMotion={data.settings.reduceMotion}
          empty={<div className="agent-chat-empty"><h2>Nouvelle discussion</h2>{!agent.model && !usesAccount(agent) && <p>Choisis un modèle pour commencer.</p>}<div className="agent-prompt-grid">{['Explique-moi un concept','Aide-moi à déboguer','Découpe mon projet','Relis mon code'].map((prompt, i) => <button onClick={() => { setText(['Explique-moi simplement le concept suivant : ', 'Aide-moi à comprendre et corriger cette erreur : ', 'Aide-moi à découper mon projet en étapes concrètes.', 'Relis mon code et explique les améliorations possibles : '][i]); composer.current?.focus(); }} key={prompt}>{prompt}</button>)}</div></div>} />
        <div className="agent-compose-area">
          <Composer agent={agent} agents={data.agents} onAgent={pickAgent} text={text} onText={setText} pending={isPending} onSend={mentions => send(false, mentions)} onStop={() => stopChat(agent.id)} input={composer} title={`Envoyer à ${providerInfo[agent.provider].name} · Entrée pour envoyer, Maj + Entrée pour une nouvelle ligne`}
            effort={agentEffort(agent, update)} projects={data.projects} projectId={project ? projectId : ''} onProject={setProjectId} />
        </div>
      </div>
    </section>}
    {editor && <AgentEditor key={editor.id} initial={editor} onClose={() => setEditor(null)} onSaved={value => { setSelectedAgentId(value.id); setTestState(s => { const next = { ...s }; delete next[value.id]; return next; }); }}/>}
    {remove && <Modal title={remove.type === 'agent' ? 'Supprimer cet agent ?' : 'Supprimer cette conversation ?'} onClose={() => setRemove(null)}><p className="agent-confirm-text">{remove.type === 'agent' ? 'Sa clé et ses conversations seront aussi supprimées.' : 'Tu pourras annuler juste après.'}</p><div className="form-actions"><Button variant="ghost" onClick={() => setRemove(null)}>Garder</Button><Button variant="danger" onClick={() => { void confirmRemove(); }}>Supprimer</Button></div></Modal>}
  </div>;
}
