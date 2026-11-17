// Pieces shared by the Agents page and the quick chat panel: rendered messages, the transcript and the composer.
import { memo, useEffect, useMemo, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';
import { Brain, Check, Copy, FileText, FolderGit2, FolderOpen, LoaderCircle, Send, Square, Wrench, X } from 'lucide-react';
import { agentOpen, errorText, openLink } from './bridge';
import { contextMarker } from './chat';
import type { RunningChat } from './chat';
import { parseMarkdown, withoutReasoning } from './markdown';
import type { Block, Inline } from './markdown';
import type { Agent, Conversation, Step } from './model';
import { useStore } from './store';
import { Button, IconButton } from './ui';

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
    {context && <details className="agent-shared-context"><summary><FolderGit2 size={13} /> Contexte du projet partagé</summary><pre>{context}</pre></details>}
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
  if (!steps.length) return null;
  const open = (step: Step, reveal: boolean) => { void agentOpen(step.root!, step.path!, reveal).then(opened => { if (!opened) toast('Ce type de fichier peut s’exécuter à l’ouverture : il est affiché dans son dossier.'); }, error => toast(errorText(error), true)); };
  return <ul className="agent-steps" aria-label="Actions de l’agent">{steps.map((step, index) => <li key={index} className={step.ok ? 'is-done' : 'is-failed'}>
    <span className="agent-step-icon">{step.ok ? (step.path ? <FileText size={12} /> : <Check size={12} />) : <X size={12} />}</span><span className="agent-step-label">{step.label}</span>
    {step.ok && step.root && step.path && <span className="agent-step-actions"><button type="button" onClick={() => open(step, false)}>Ouvrir</button><IconButton label={`Afficher ${step.path} dans son dossier`} onClick={() => open(step, true)}><FolderOpen size={13} /></IconButton></span>}
  </li>)}</ul>;
}

export function Transcript({ agent, conversation, pending, busy, failure, empty, onRetry, reduceMotion, scroller }: { agent: Agent; conversation?: Conversation; pending?: RunningChat; busy: boolean; failure?: string; empty: ReactNode; onRetry: () => void; reduceMotion: boolean; scroller?: RefObject<HTMLDivElement | null> }) {
  const { toast } = useStore(), own = useRef<HTMLDivElement>(null), node = scroller ?? own, pinned = useRef(true), lastTop = useRef(0);
  // Follow the answer while it is written, unless the reader scrolled up. A question waiting for an answer is always brought into view.
  useEffect(() => { const element = node.current; if (element && (pinned.current || pending?.confirm)) element.scrollTo({ top: element.scrollHeight, behavior: pending || reduceMotion ? 'auto' : 'smooth' }); }, [conversation?.messages.length, conversation?.id, pending?.text, pending?.thinking, pending?.status, pending?.steps.length, !!pending?.confirm, !!pending, failure, reduceMotion]);
  useEffect(() => { pinned.current = true; }, [conversation?.id]);
  const writing = pending ? withoutReasoning(pending.text) : '', active = pending && (writing || pending.thinking || pending.steps.length || pending.confirm);
  return <div className="agent-transcript" ref={node} role="log" aria-label="Conversation" aria-live="polite" onScroll={event => { // Only scrolling up lets go of the bottom: the steps of a smooth scroll down must not.
      const element = event.currentTarget, top = element.scrollTop; if (element.scrollHeight - top - element.clientHeight < 60) pinned.current = true; else if (top < lastTop.current - 2) pinned.current = false; lastTop.current = top; }}>
    {!conversation?.messages.length && !pending ? empty : conversation?.messages.map(message => <article key={message.id} className={`agent-message ${message.role}`}><div className="agent-message-meta"><span>{message.role === 'user' ? 'Toi' : agent.name}</span><time>{new Date(message.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</time><IconButton label="Copier le message" onClick={() => { void copyText(message.content, toast, 'Message copié'); }}><Copy size={13} /></IconButton></div>
      {message.thinking && <Reasoning text={message.thinking} />}{message.steps && <Steps steps={message.steps} />}<MessageBody text={message.content} role={message.role} /></article>)}
    {pending && active && <article className="agent-message assistant is-writing"><div className="agent-message-meta"><span>{agent.name}</span></div>
      <Reasoning text={pending.thinking} live={!writing} /><Steps steps={pending.steps} />
      {pending.confirm && <div className="agent-confirm" role="alertdialog" aria-label={pending.confirm.title}><strong>{pending.confirm.title}</strong><code>{pending.confirm.detail}</code>{pending.confirm.preview && <pre>{pending.confirm.preview}</pre>}<div><Button variant="primary" onClick={() => pending.confirm?.answer(true)}>Autoriser</Button><Button onClick={() => pending.confirm?.answer(false)}>Refuser</Button></div></div>}
      {writing && <MessageBody text={writing} role="assistant" />}</article>}
    {pending && !writing && !pending.confirm && <div className="agent-thinking"><LoaderCircle size={15} className="agent-spin" /><span>{pending.status || `${agent.name} réfléchit…`}</span></div>}
    {failure && <p className="agent-error" role="alert">{failure}</p>}
    {!busy && conversation?.messages.at(-1)?.role === 'user' && <Button variant="secondary" onClick={onRetry}>Renvoyer ce message</Button>}
  </div>;
}

/** Quick switches under the composer: reasoning before answering, and the right to act with tools. `tools` is null when the agent cannot use tools. */
export type ComposerToggles = { thinking: boolean | null; tools: boolean | null; onThinking: () => void; onTools: () => void };
export function Composer({ agent, text, onText, pending, onSend, onStop, input, title, toggles }: { agent: Agent; text: string; onText: (value: string) => void; pending: boolean; onSend: () => void; onStop: () => void; input?: RefObject<HTMLTextAreaElement | null>; title: string; toggles?: ComposerToggles }) {
  const own = useRef<HTMLTextAreaElement>(null), field = input ?? own, wasPending = useRef(pending);
  // The field is disabled while the agent answers: give it the cursor back when the answer ends, unless the user went elsewhere.
  useEffect(() => { if (wasPending.current && !pending && (document.activeElement === document.body || field.current?.closest('.agent-composer')?.contains(document.activeElement))) field.current?.focus(); wasPending.current = pending; }, [pending]);
  return <><form className="agent-composer" onSubmit={event => { event.preventDefault(); onSend(); }}>
    <textarea ref={field} aria-label="Message à l’agent" placeholder={`Écris à ${agent.name}…`} rows={2} value={text} onChange={event => onText(event.target.value)} maxLength={20000} disabled={pending} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); onSend(); } }} />
    {pending ? <button type="button" className="agent-send is-stop" aria-label="Arrêter la réponse" title="Arrêter la réponse" onClick={onStop}><Square size={15} fill="currentColor" /></button>
      : <button type="submit" className="agent-send" aria-label="Envoyer le message" title={title} disabled={!text.trim()}><Send size={18} /></button>}
  </form>
  {toggles && (toggles.thinking !== null || toggles.tools !== null) && <div className="agent-toggles" role="group" aria-label="Options de l’agent">
    {toggles.thinking !== null && <button type="button" aria-pressed={toggles.thinking} className={toggles.thinking ? 'active' : ''} disabled={pending} onClick={toggles.onThinking} title="L’agent raisonne avant de répondre : plus lent, son raisonnement s’affiche"><Brain size={13} />Réflexion</button>}
    {toggles.tools !== null && <button type="button" aria-pressed={toggles.tools} className={toggles.tools ? 'active' : ''} disabled={pending} onClick={toggles.onTools} title="L’agent peut créer et modifier des projets, tickets, notes, événements et fichiers"><Wrench size={13} />Outils</button>}
  </div>}</>;
}
