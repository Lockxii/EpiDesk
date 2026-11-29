// Pieces shared by the Agents page and the quick chat panel: rendered messages, the transcript and the composer.
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode, RefObject } from 'react';
import { Bot, Brain, CalendarDays, Check, ChevronDown, Copy, FileText, FolderGit2, FolderOpen, HardDrive, LayoutGrid, Link2, ListChecks, LoaderCircle, MessageCircle, PenLine, Plus, Send, Shield, Square, StickyNote, Ticket, Wrench, X, Zap } from 'lucide-react';
import { agentFind, agentOpen, agentRead, errorText, native, openLink } from './bridge';
import { artifactsDir, contextMarker } from './chat';
import type { RunningChat } from './chat';
import { parseMarkdown, withoutReasoning } from './markdown';
import type { Block, Inline } from './markdown';
import { providerInfo } from './model';
import type { Agent, Conversation, Effort, Permission, Step, Workspace } from './model';
import { Blocks } from './RichBlocks';
import { useStore } from './store';
import { forcedTool, mentionItems, mentionKinds, mentionsIn, searchMentions, searchTools, triggerAt } from './mentions';
import type { Mention, MentionKind } from './mentions';
import { effortChoices, effortLabels, effortOf, fileRoots, modeOf, toolDefinitions, toolGroups, usesTools, withPermission } from './tools';
import { Brand, Button, IconButton, Modal, Select } from './ui';

type Notify = (message: string, error?: boolean) => void;
async function copyText(text: string, toast: Notify, done: string) { try { await navigator.clipboard.writeText(text); toast(done); } catch { toast('Copie impossible', true); } }

function inline(parts: Inline[], toast: Notify): ReactNode[] {
  return parts.map((part, index) => {
    if (part.type === 'text') return part.text;
    if (part.type === 'code') return <code key={index}>{part.text}</code>;
    if (part.type === 'link') return <a key={index} href={part.href} onClick={event => { event.preventDefault(); void openLink(part.href).catch(error => toast(errorText(error), true)); }}>{inline(part.children, toast)}</a>;
    const Tag = part.type === 'strong' ? 'strong' : part.type === 'em' ? 'em' : 's';
    return <Tag key={index}>{inline(part.children, toast)}</Tag>;
  });
}
function blocks(items: Block[], toast: Notify): ReactNode[] {
  return items.map((block, index) => {
    switch (block.type) {
      case 'paragraph': return <p key={index}>{inline(block.inline, toast)}</p>;
      case 'heading': { const Tag = block.level <= 1 ? 'h3' : block.level === 2 ? 'h4' : 'h5'; return <Tag key={index}>{inline(block.inline, toast)}</Tag>; }
      case 'code': return <div className="agent-code" key={index}><div><span>{block.language || 'Code'}</span><IconButton label="Copier le code" onClick={() => { void copyText(block.text, toast, 'Code copié'); }}><Copy size={13} /></IconButton></div><pre><code>{block.text}</code></pre></div>;
      case 'list': { const Tag = block.ordered ? 'ol' : 'ul'; return <Tag key={index} start={block.ordered && block.start !== 1 ? block.start : undefined}>{block.items.map((item, at) => <li key={at}>{item.length === 1 && item[0].type === 'paragraph' ? inline(item[0].inline, toast) : blocks(item, toast)}</li>)}</Tag>; }
      case 'quote': return <blockquote key={index}>{blocks(block.blocks, toast)}</blockquote>;
      case 'table': return <div className="agent-table" key={index}><table><thead><tr>{block.head.map((cell, at) => <th key={at}>{inline(cell, toast)}</th>)}</tr></thead><tbody>{block.rows.map((row, at) => <tr key={at}>{row.map((cell, column) => <td key={column}>{inline(cell, toast)}</td>)}</tr>)}</tbody></table></div>;
      default: return <hr key={index} />;
    }
  });
}
/** Assistant answers are read as Markdown; what the user typed is shown exactly as written. */
export const MessageBody = memo(function MessageBody({ text, role }: { text: string; role: 'user' | 'assistant' }) {
  const { toast } = useStore();
  const splitAt = role === 'user' ? text.indexOf(contextMarker) : -1;
  const body = splitAt >= 0 ? text.slice(0, splitAt) : text, context = splitAt >= 0 ? text.slice(splitAt + contextMarker.length) : '';
  const tree = useMemo(() => role === 'assistant' ? parseMarkdown(withoutReasoning(body)) : null, [body, role]);
  return <>
    {tree ? <div className="agent-markdown">{blocks(tree, toast)}</div> : <div className="agent-message-text">{body}</div>}
    {context && <details className="agent-shared-context"><summary><FolderGit2 size={13} /> Contexte partagé</summary><pre>{context}</pre></details>}
  </>;
});

/** The model's reasoning, folded away once the answer is there. */
function Reasoning({ text, live = false }: { text: string; live?: boolean }) {
  const end = useRef<HTMLPreElement>(null);
  useEffect(() => { if (live && end.current) end.current.scrollTop = end.current.scrollHeight; }, [text, live]);
  if (!text.trim()) return null;
  return <details className={`agent-reasoning ${live ? 'is-live' : ''}`} open={live}><summary><Brain size={13} />{live ? 'Raisonnement en cours…' : 'Raisonnement'}</summary><pre ref={end}>{text.trim()}</pre></details>;
}
/** What the agent did during an answer; files it created or changed can be opened from here. */
function Steps({ steps }: { steps: Step[] }) {
  const { toast } = useStore();
  // What an action shows as a block under the answer (a checklist, a card, a chart…) is not listed a second time here.
  steps = steps.filter(step => !(step.ok && step.block));
  if (!steps.length) return null;
  const open = (step: Step, reveal: boolean) => { void agentOpen(step.root!, step.path!, reveal).then(opened => { if (!opened) toast('Ce type de fichier peut s’exécuter à l’ouverture : il est affiché dans son dossier.'); }, error => toast(errorText(error), true)); };
  return <ul className="agent-steps" aria-label="Actions de l’agent">{steps.map((step, index) => <li key={index} className={step.ok ? 'is-done' : 'is-failed'}>
    <span className="agent-step-icon">{step.ok ? (step.path ? <FileText size={12} /> : <Check size={12} />) : <X size={12} />}</span><span className="agent-step-label">{step.label}</span>
    {step.ok && step.root && step.path && <span className="agent-step-actions"><button type="button" onClick={() => open(step, false)}>Ouvrir</button><IconButton label={`Afficher ${step.path} dans son dossier`} onClick={() => open(step, true)}><FolderOpen size={13} /></IconButton></span>}
    {step.ok && step.url && !step.path && <span className="agent-step-actions"><button type="button" title={step.url} onClick={() => { void openLink(step.url!).catch(error => toast(errorText(error), true)); }}>Ouvrir</button></span>}
  </li>)}</ul>;
}

const alwaysFor: Record<Permission, string> = { write: 'modifier un fichier', delete: 'supprimer', run: 'lancer une commande', urls: 'ouvrir une adresse web' };
export function Transcript({ agent, conversation, pending, busy, failure, empty, onRetry, reduceMotion, scroller }: { agent: Agent; conversation?: Conversation; pending?: RunningChat; busy: boolean; failure?: string; empty: ReactNode; onRetry: () => void; reduceMotion: boolean; scroller?: RefObject<HTMLDivElement | null> }) {
  const { toast } = useStore(), own = useRef<HTMLDivElement>(null), node = scroller ?? own, pinned = useRef(true), lastTop = useRef(0);
  // Follow the answer while it is written, unless the reader scrolled up. A question waiting for an answer is always brought into view.
  useEffect(() => { const element = node.current; if (element && (pinned.current || pending?.confirm)) element.scrollTo({ top: element.scrollHeight, behavior: pending || reduceMotion ? 'auto' : 'smooth' }); }, [conversation?.messages.length, conversation?.id, pending?.text, pending?.thinking, pending?.status, pending?.steps.length, !!pending?.confirm, !!pending, failure, reduceMotion]);
  useEffect(() => { pinned.current = true; }, [conversation?.id]);
  const writing = pending ? withoutReasoning(pending.text) : '', active = pending && (writing || pending.thinking || pending.steps.length || pending.confirm);
  return <div className="agent-transcript" ref={node} role="log" aria-label="Conversation" aria-live="polite" onScroll={event => { // Only scrolling up lets go of the bottom: the steps of a smooth scroll down must not.
      const element = event.currentTarget, top = element.scrollTop; if (element.scrollHeight - top - element.clientHeight < 60) pinned.current = true; else if (top < lastTop.current - 2) pinned.current = false; lastTop.current = top; }}>
    {!conversation?.messages.length && !pending ? empty : conversation?.messages.map(message => <article key={message.id} className={`agent-message ${message.role}`}><div className="agent-message-meta"><span>{message.role === 'user' ? 'Toi' : agent.name}</span><time>{new Date(message.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</time><IconButton label="Copier le message" onClick={() => { void copyText(message.content, toast, 'Message copié'); }}><Copy size={13} /></IconButton></div>
      {message.thinking && <Reasoning text={message.thinking} />}{message.steps && <Steps steps={message.steps} />}<MessageBody text={message.content} role={message.role} />{message.steps && <Blocks steps={message.steps} />}</article>)}
    {pending && active && <article className="agent-message assistant is-writing"><div className="agent-message-meta"><span>{agent.name}</span></div>
      <Reasoning text={pending.thinking} live={!writing} /><Steps steps={pending.steps} />
      {pending.confirm && <div className="agent-confirm" role="alertdialog" aria-label={pending.confirm.title}><strong>{pending.confirm.title}</strong><code>{pending.confirm.detail}</code>{pending.confirm.preview && <pre>{pending.confirm.preview}</pre>}<div><Button variant="primary" onClick={() => pending.confirm?.answer(true)}>Autoriser</Button>{pending.confirm.permission && <Button title={`${agent.name} ne demandera plus pour ${alwaysFor[pending.confirm.permission]}. À retirer dans le menu des modes.`} onClick={() => { const what = pending.confirm?.permission; pending.confirm?.answer(true, true); if (what) toast(`${agent.name} ne demandera plus pour ${alwaysFor[what]}.`); }}>Toujours autoriser</Button>}<Button onClick={() => pending.confirm?.answer(false)}>Refuser</Button></div></div>}
      {writing && <MessageBody text={writing} role="assistant" />}<Blocks steps={pending.steps} /></article>}
    {pending && !writing && !pending.confirm && <div className="agent-thinking"><LoaderCircle size={15} className="agent-spin" /><span>{pending.status || `${agent.name} réfléchit…`}</span></div>}
    {failure && <p className="agent-error" role="alert">{failure}</p>}
    {!busy && conversation?.messages.at(-1)?.role === 'user' && <Button variant="secondary" onClick={onRetry}>Renvoyer ce message</Button>}
  </div>;
}

export const ProviderMark = ({ provider, size }: { provider: Agent['provider']; size: number }) => providerInfo[provider].brand ? <Brand name={providerInfo[provider].brand} size={size} /> : provider === 'local' ? <HardDrive size={size} /> : <Bot size={size} />;

/** How much an agent reasons before answering, as set from the chat. `effort` is null when it cannot be set for this agent. */
export type EffortSetting = { effort: Effort | 'auto' | null; efforts: (Effort | 'auto')[]; onEffort: (level: Effort | 'auto') => void };
export function agentEffort(agent: Agent, update: (change: (prev: Workspace) => Workspace) => void): EffortSetting {
  const efforts = effortChoices(agent);
  // The old on/off switch follows the level, for workspaces opened by an earlier version.
  return { effort: efforts.length ? effortOf(agent) : null, efforts, onEffort: level => update(prev => ({ ...prev, agents: prev.agents.map(item => item.id === agent.id ? { ...item, effort: level === 'auto' ? undefined : level, thinking: level !== 'off' && level !== 'auto' } : item) })) };
}
const effortShort: Record<Effort | 'auto', string> = { auto: 'Auto', off: 'Sans', low: 'Rapide', medium: 'Normale', high: 'Poussée', max: 'Max' };
/** A slider to grab: the further right, the longer the model reasons. Its filled part shines faster as the level rises. */
export function EffortSlider({ value, choices, onChange, disabled = false, wide = false }: { value: Effort | 'auto'; choices: (Effort | 'auto')[]; onChange: (level: Effort | 'auto') => void; disabled?: boolean; wide?: boolean }) {
  const at = Math.max(0, choices.indexOf(value)), last = Math.max(1, choices.length - 1);
  // How strongly it shines: nothing when the model does not reason (or decides by itself), then one step per level.
  const heat = value === 'off' || value === 'auto' ? 0 : value === 'low' ? 1 : value === 'medium' ? 2 : value === 'high' ? 3 : 4;
  return <label className={`effort-slider shine-${heat} ${wide ? 'is-wide' : ''} ${disabled ? 'is-disabled' : ''}`} style={{ '--ratio': at / last } as CSSProperties} title={`${effortLabels[value]} : plus le niveau est haut, plus l’agent raisonne longtemps avant de répondre`}>
    <Brain size={14} />
    <span className="effort-track"><i className="effort-fill" />{choices.map((choice, index) => <i key={choice} className={`effort-stop ${index <= at ? 'is-passed' : ''}`} style={{ '--at': index / last } as CSSProperties} />)}
      <input type="range" min={0} max={last} step={1} value={at} disabled={disabled} aria-label="Niveau de réflexion" aria-valuetext={effortLabels[value]} onChange={event => onChange(choices[Number(event.target.value)] ?? choices[0])} /></span>
    <span className="effort-name">{effortShort[value]}</span>
  </label>;
}

export const NEW_AGENT = '__nouvel-agent';
/** How far an agent goes on its own, as one choice: the modes, with Code split by whether file changes are asked for. */
type Stance = 'chat' | 'plan' | 'ask' | 'edits' | 'yolo';
const stances: { id: Stance; name: string; short: string; text: string; more: string; icon: ReactNode }[] = [
  { id: 'chat', name: 'Chat', short: 'Chat', text: 'Discute et consulte, sans rien modifier', more: 'Il lit ton espace, tes fichiers et internet, mais ne crée, ne modifie et ne supprime rien.', icon: <MessageCircle size={15} /> },
  { id: 'plan', name: 'Mode plan', short: 'Plan', text: 'Prépare une checklist à valider', more: 'Il se renseigne, puis propose des étapes que tu coches toi-même. Rien d’autre n’est modifié.', icon: <ListChecks size={15} /> },
  { id: 'ask', name: 'Demander la permission', short: 'Demander', text: 'Demande avant chaque action sensible', more: 'Il agit dans EpiDesk, et attend ton accord avant de modifier un fichier, de supprimer, de lancer une commande ou d’ouvrir une adresse que personne n’a donnée.', icon: <Shield size={15} /> },
  { id: 'edits', name: 'Accepter les modifications', short: 'Modifs', text: 'Modifie les fichiers sans demander', more: 'Il écrit, déplace et copie les fichiers sans demander (l’ancienne version est gardée). Il demande encore avant de supprimer ou de lancer une commande.', icon: <PenLine size={15} /> },
  { id: 'yolo', name: 'Tout autoriser (Yolo)', short: 'Yolo', text: 'Toutes les permissions, aucune question', more: 'Fichiers, suppressions, commandes et internet sans aucune question. Seule une commande capable d’effacer un disque est encore montrée avant.', icon: <Zap size={15} /> },
];
const stanceOf = (agent: Pick<Agent, 'mode' | 'autoWrite'>): Stance => { const mode = modeOf(agent); return mode === 'code' ? (agent.autoWrite ? 'edits' : 'ask') : mode; };
const permissionNames: Record<Permission, string> = { write: 'Fichiers', delete: 'Suppressions', run: 'Commandes', urls: 'Adresses web' };
const YOLO_SEEN = 'epidesk.yolo-seen';
/** The mode of an agent, picked from a menu under the message field. What was answered « Toujours autoriser » to a question
 *  is listed at the bottom of the menu, where it can be withdrawn. Yolo is explained once before it is switched on. */
function ModeMenu({ agent, disabled }: { agent: Agent; disabled: boolean }) {
  const { update } = useStore(), stance = stanceOf(agent), current = stances.find(item => item.id === stance)!, [open, setOpen] = useState(false), [warning, setWarning] = useState(false), root = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null);
  const patch = (change: (item: Agent) => Agent) => update(prev => ({ ...prev, agents: prev.agents.map(item => item.id === agent.id ? change(item) : item) }));
  const apply = (next: Stance) => patch(item => next === 'ask' || next === 'edits' ? { ...item, mode: 'code', autoWrite: next === 'edits' } : { ...item, mode: next });
  const close = (focus = true) => { setOpen(false); if (focus) button.current?.focus(); };
  const choose = (next: Stance) => {
    close();
    if (next === stance) return;
    let seen = false;
    try { seen = localStorage.getItem(YOLO_SEEN) === '1'; } catch { /* facultatif */ }
    if (next === 'yolo' && !seen) { setWarning(true); return; }
    apply(next);
  };
  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    const away = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);
  // Lasting agreements, other than file changes (those are the « Accepter les modifications » mode).
  const granted = (agent.allow ?? []).filter(item => item !== 'write');
  const move = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = [...(root.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])], at = items.indexOf(document.activeElement as HTMLElement);
    items[(at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
  };
  return <div className={`mode-menu stance-${stance} ${open ? 'is-open' : ''}`} ref={root}>
    <button ref={button} type="button" className="mode-pill" aria-haspopup="menu" aria-expanded={open} aria-label={`Mode : ${current.name}`} title={current.more} disabled={disabled} onClick={() => setOpen(value => !value)}>{current.icon}<span>{current.short}</span><ChevronDown size={13} className="mode-chevron" /></button>
    {open && <div className="mode-panel" role="menu" aria-label="Mode de l’agent" onKeyDown={move}>
      <div className="mode-panel-title">Mode de {agent.name}</div>
      {stances.map(item => <button key={item.id} type="button" role="menuitemradio" aria-checked={item.id === stance} className={`mode-option stance-${item.id}`} title={item.more} onClick={() => choose(item.id)}>
        <span className="mode-option-icon">{item.icon}</span><span className="mode-option-text"><b>{item.name}</b><small>{item.text}</small></span>{item.id === stance && <Check size={15} className="mode-option-check" />}</button>)}
      <div className="mode-granted">{granted.length ? <><span>Toujours autorisé :</span>{granted.map(item => <button key={item} type="button" className="mode-grant" aria-label={`Retirer l’autorisation : ${permissionNames[item]}`} title="Retirer cette autorisation" onClick={() => patch(other => withPermission(other, item, false))}>{permissionNames[item]}<X size={11} /></button>)}</>
        : <span>Quand {agent.name} te demande un accord, « Toujours autoriser » évite la question les fois suivantes.</span>}</div>
    </div>}
    {warning && <Modal title="Activer le mode Yolo ?" icon={<Zap size={16} />} onClose={() => setWarning(false)}>
      <div className="yolo-warning"><p><b>{agent.name}</b> aura toutes les permissions et ne te demandera plus rien : modifier et supprimer des fichiers, lancer des commandes, ouvrir n’importe quelle adresse web.</p>
        <ul><li>Les fichiers supprimés vont à la corbeille et les suppressions dans EpiDesk s’annulent ; une commande, elle, ne s’annule pas.</li><li>Une page web lue par l’agent peut essayer de le détourner : garde ce mode pour les tâches que tu suis du regard.</li><li>Tu peux arrêter une réponse à tout moment, et changer de mode d’un clic.</li></ul></div>
      <div className="form-actions"><Button onClick={() => setWarning(false)}>Annuler</Button><Button variant="primary" onClick={() => { try { localStorage.setItem(YOLO_SEEN, '1'); } catch { /* facultatif */ } setWarning(false); apply('yolo'); }}><Zap size={14} />Activer Yolo</Button></div>
    </Modal>}
  </div>;
}
const mentionIcons: Record<MentionKind, ReactNode> = { project: <FolderGit2 size={13} />, ticket: <Ticket size={13} />, note: <StickyNote size={13} />, event: <CalendarDays size={13} />, link: <Link2 size={13} />, view: <LayoutGrid size={13} />, file: <FileText size={13} /> };
const samePath = (a: string, b: string) => a.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() === b.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
type Suggestion = { key: string; icon: ReactNode; label: string; detail: string; insert: string; mention?: Mention };
/** The message field and, right under it, what the message is sent with: the agent, a project to join, the reasoning level.
 *  Typing "@" offers what can be shared with the message: the items of the workspace, whole views of it, and the files of
 *  the folders the agent may reach. "/", at the start of a word, offers the agent's tools, to make it start with one. */
export function Composer({ agent, agents, onAgent, text, onText, pending, onSend, onStop, input, title, effort, projects, projectId = '', onProject }: { agent: Agent; agents: Agent[]; onAgent: (id: string) => void; text: string; onText: (value: string) => void; pending: boolean; onSend: (mentions: Mention[]) => void; onStop: () => void; input?: RefObject<HTMLTextAreaElement | null>; title: string; effort: EffortSetting; projects?: { id: string; name: string }[]; projectId?: string; onProject?: (id: string) => void }) {
  const { data } = useStore();
  const own = useRef<HTMLTextAreaElement>(null), field = input ?? own, wasPending = useRef(pending), caret = useRef<number | null>(null), list = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ sign: '@' | '/'; start: number; query: string; index: number } | null>(null), [picked, setPicked] = useState<Mention[]>([]), [folder, setFolder] = useState(''), [files, setFiles] = useState<Mention[]>([]);
  const items = useMemo(() => mentionItems(data), [data.projects, data.tickets, data.notes, data.events, data.resources, data.board]);
  // The tools this agent would be offered: the file ones need a folder to work in (the desktop app always has the artifacts folder).
  const mode = modeOf(agent), tools = useMemo(() => usesTools(agent) ? toolDefinitions(data, native || fileRoots(data, agent, '').length > 0, toolGroups(agent), modeOf(agent)).map(item => item.function) : [], [agent, data.board, data.projects]);
  const mentions = useMemo(() => mentionsIn(text, items, picked), [text, items, picked]), forced = useMemo(() => forcedTool(text, tools.map(item => item.name)), [text, tools]);
  // Files of the folders the agent may reach (its documents, the project folders, its own folders), found by name once two letters are typed.
  useEffect(() => { let alive = true; void artifactsDir().then(value => { if (alive) setFolder(value); }); return () => { alive = false; }; }, []);
  const roots = useMemo(() => fileRoots(data, agent, folder), [data.projects, agent.folders, folder]), wanted = menu?.sign === '@' ? menu.query.trim() : '';
  useEffect(() => {
    if (!native || !roots.length || wanted.length < 2) { setFiles([]); return; }
    let alive = true;
    const timer = setTimeout(() => { void agentFind(roots.map(item => item.path), wanted, false).then(found => { if (alive) setFiles(found.slice(0, 6).map(item => { const shown = `${roots.find(candidate => samePath(candidate.path, item.root))?.alias ?? item.root.split(/[\\/]/).pop()}/${item.path}`; return { kind: 'file' as const, id: `${item.root}|${item.path}`, label: item.path.split('/').pop() || item.path, detail: shown, root: item.root, path: item.path, shown }; })); }, () => { if (alive) setFiles([]); }); }, 160);
    return () => { alive = false; clearTimeout(timer); };
  }, [wanted, roots]);
  const options: Suggestion[] = !menu ? [] : menu.sign === '@'
    ? [...searchMentions(items, menu.query), ...files].map(item => ({ key: `${item.kind}-${item.id}`, icon: mentionIcons[item.kind], label: item.label, detail: [mentionKinds[item.kind], item.detail].filter(Boolean).join(' · '), insert: `@${item.label} `, mention: item }))
    : searchTools(tools, menu.query).map(item => ({ key: item.name, icon: <Wrench size={13} />, label: `/${item.name}`, detail: item.description.split(/[.:]/)[0], insert: `/${item.name} ` }));
  const shown = !!menu && options.length > 0 && !pending, active = Math.min(menu?.index ?? 0, Math.max(0, options.length - 1));
  // The field is disabled while the agent answers: give it the cursor back when the answer ends, unless the user went elsewhere.
  useEffect(() => { if (wasPending.current && !pending && (document.activeElement === document.body || field.current?.closest('.agent-composer')?.contains(document.activeElement))) field.current?.focus(); wasPending.current = pending; }, [pending]);
  // The field grows with the text, up to a third of a screen, then scrolls: no handle to drag.
  useLayoutEffect(() => { const area = field.current; if (!area) return; area.style.height = 'auto'; area.style.height = `${Math.min(area.scrollHeight, 220)}px`; if (caret.current !== null) { area.setSelectionRange(caret.current, caret.current); caret.current = null; } }, [text, agent.id]);
  useEffect(() => { if (!text) { setPicked([]); setMenu(null); } }, [text]);
  useEffect(() => { list.current?.querySelector('.focused')?.scrollIntoView({ block: 'nearest' }); }, [active, shown]);
  const look = (value: string, at: number) => { const found = triggerAt(value, at); setMenu(previous => found ? { ...found, index: previous && previous.sign === found.sign && previous.query === found.query ? previous.index : 0 } : null); };
  const choose = (option: Suggestion) => {
    if (!menu) return;
    const end = field.current?.selectionStart ?? text.length, next = `${text.slice(0, menu.start)}${option.insert}${text.slice(end).replace(/^ /, '')}`;
    caret.current = menu.start + option.insert.length;
    if (option.mention) setPicked(previous => [...previous.filter(item => !(item.kind === option.mention!.kind && item.id === option.mention!.id)), option.mention!].slice(-12));
    // A file is read as soon as it is picked, so its content can travel with the message; a long one is shared in part.
    if (option.mention?.kind === 'file' && option.mention.root && option.mention.path) { const { id, root, path } = option.mention; void agentRead(root, path).then(file => setPicked(previous => previous.map(item => item.kind === 'file' && item.id === id ? { ...item, content: file.truncated || file.content.length > 6000 ? `${file.content.slice(0, 6000)}\n… (suite à lire avec read_file)` : file.content } : item)), () => undefined); }
    setMenu(null); onText(next); field.current?.focus();
  };
  const send = () => { if (shown) return; onSend(mentions); };
  return <div className={`agent-compose ${usesTools(agent) ? `is-${mode}` : ''}`}>
    {shown && <div className="agent-suggest" ref={list} role="listbox" aria-label={menu!.sign === '@' ? 'Éléments à citer' : 'Outils à utiliser'}>
      <div className="agent-suggest-title">{menu!.sign === '@' ? 'Partager avec le message' : 'Commencer par un outil'}</div>
      {options.map((option, index) => <div role="option" aria-selected={index === active} className={`agent-suggest-item ${index === active ? 'focused' : ''}`} key={option.key} onPointerDown={event => event.preventDefault()} onPointerMove={() => { if (index !== active) setMenu(previous => previous && { ...previous, index }); }} onClick={() => choose(option)}>
        <span className="agent-suggest-icon">{option.icon}</span><span className="agent-suggest-label">{option.label}</span><small>{option.detail}</small></div>)}
    </div>}
    <form className="agent-composer" onSubmit={event => { event.preventDefault(); send(); }}>
      <div className="agent-composer-main">
        <textarea ref={field} aria-label="Message à l’agent" placeholder={usesTools(agent) && mode === 'plan' ? `Que veux-tu préparer ? ${agent.name} en fait une checklist… @ pour citer` : `Écris à ${agent.name}… @ pour citer${tools.length ? ', / pour un outil' : ''}`} rows={1} value={text} maxLength={20000} disabled={pending}
          onChange={event => { onText(event.target.value); look(event.target.value, event.target.selectionStart); }} onSelect={event => look(event.currentTarget.value, event.currentTarget.selectionStart)} onBlur={() => setMenu(null)}
          onKeyDown={event => {
            if (shown && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) { event.preventDefault(); setMenu(previous => previous && { ...previous, index: (active + (event.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length }); return; }
            if (shown && (event.key === 'Enter' || event.key === 'Tab') && !event.nativeEvent.isComposing) { event.preventDefault(); choose(options[active]); return; }
            // Closing the menu must not close the panel the field sits in.
            if (shown && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setMenu(null); return; }
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(); }
          }} />
        {(forced || mentions.length > 0) && <div className="agent-chips" aria-label="Joint au message">
          {forced && <span className="agent-chip is-tool" title={`L’agent commencera par l’outil ${forced.tool}`}><Wrench size={12} />{forced.tool}</span>}
          {mentions.map(item => <span className="agent-chip" key={`${item.kind}-${item.id}`} title={`${mentionKinds[item.kind]} partagé avec le message${item.shown ? ` : ${item.shown}` : ''}`}>{mentionIcons[item.kind]}{item.label}</span>)}
        </div>}
      </div>
      {pending ? <button type="button" className="agent-send is-stop" aria-label="Arrêter la réponse" title="Arrêter la réponse" onClick={onStop}><Square size={14} fill="currentColor" /></button>
        : <button type="submit" className="agent-send" aria-label="Envoyer le message" title={title} disabled={!text.trim()}><Send size={16} /></button>}
    </form>
    <div className="agent-compose-bar" role="group" aria-label="Options du message">
      <Select label="Agent" className="agent-pill agent-pick" value={agent.id} disabled={pending} onChange={onAgent} options={[...agents.map(item => ({ value: item.id, label: item.name, icon: <ProviderMark provider={item.provider} size={14} /> })), { value: NEW_AGENT, label: 'Ajouter un agent', icon: <Plus size={14} /> }]} />
      {projects && onProject && projects.length > 0 && <Select label="Contexte du projet" className={`agent-pill agent-project ${projectId ? 'active' : ''}`} value={projectId} disabled={pending} onChange={onProject} options={[{ value: '', label: projectId ? 'Aucun projet' : 'Joindre un projet', icon: <FolderGit2 size={13} /> }, ...projects.map(item => ({ value: item.id, label: item.name, icon: <FolderGit2 size={13} /> }))]} />}
      {usesTools(agent) && <ModeMenu agent={agent} disabled={pending} />}
      <span className="spacer" />
      {effort.effort !== null && <EffortSlider value={effort.effort} choices={effort.efforts} onChange={effort.onEffort} disabled={pending} />}
    </div></div>;
}
