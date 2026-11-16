// Pieces shared by the Agents page and the quick chat panel: rendered messages, the transcript and the composer.
import { memo, useEffect, useMemo, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';
import { Copy, FolderGit2, LoaderCircle, Send, Square } from 'lucide-react';
import { errorText, openLink } from './bridge';
import { contextMarker } from './chat';
import type { RunningChat } from './chat';
import { parseMarkdown, withoutReasoning } from './markdown';
import type { Block, Inline } from './markdown';
import type { Agent, Conversation } from './model';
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

export function Transcript({ agent, conversation, pending, busy, failure, empty, onRetry, reduceMotion, scroller }: { agent: Agent; conversation?: Conversation; pending?: RunningChat; busy: boolean; failure?: string; empty: ReactNode; onRetry: () => void; reduceMotion: boolean; scroller?: RefObject<HTMLDivElement | null> }) {
  const { toast } = useStore(), own = useRef<HTMLDivElement>(null), node = scroller ?? own, pinned = useRef(true);
  // Follow the answer while it is written, unless the reader scrolled up.
  useEffect(() => { const element = node.current; if (element && pinned.current) element.scrollTo({ top: element.scrollHeight, behavior: pending?.text || reduceMotion ? 'auto' : 'smooth' }); }, [conversation?.messages.length, conversation?.id, pending?.text, pending?.status, !!pending, failure, reduceMotion]);
  useEffect(() => { pinned.current = true; }, [conversation?.id]);
  const writing = pending ? withoutReasoning(pending.text) : '';
  return <div className="agent-transcript" ref={node} role="log" aria-label="Conversation" aria-live="polite" onScroll={event => { const element = event.currentTarget; pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 60; }}>
    {!conversation?.messages.length && !pending ? empty : conversation?.messages.map(message => <article key={message.id} className={`agent-message ${message.role}`}><div className="agent-message-meta"><span>{message.role === 'user' ? 'Toi' : agent.name}</span><time>{new Date(message.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</time><IconButton label="Copier le message" onClick={() => { void copyText(message.content, toast, 'Message copié'); }}><Copy size={13} /></IconButton></div><MessageBody text={message.content} role={message.role} /></article>)}
    {pending && writing && <article className="agent-message assistant is-writing"><div className="agent-message-meta"><span>{agent.name}</span></div><MessageBody text={writing} role="assistant" /></article>}
    {pending && !writing && <div className="agent-thinking"><LoaderCircle size={15} className="agent-spin" /><span>{pending.status || `${agent.name} réfléchit…`}</span></div>}
    {failure && <p className="agent-error" role="alert">{failure}</p>}
    {!busy && conversation?.messages.at(-1)?.role === 'user' && <Button variant="secondary" onClick={onRetry}>Renvoyer ce message</Button>}
  </div>;
}

export function Composer({ agent, text, onText, pending, onSend, onStop, input, title }: { agent: Agent; text: string; onText: (value: string) => void; pending: boolean; onSend: () => void; onStop: () => void; input?: RefObject<HTMLTextAreaElement | null>; title: string }) {
  const own = useRef<HTMLTextAreaElement>(null), field = input ?? own, wasPending = useRef(pending);
  // The field is disabled while the agent answers: give it the cursor back when the answer ends, unless the user went elsewhere.
  useEffect(() => { if (wasPending.current && !pending && (document.activeElement === document.body || field.current?.closest('.agent-composer')?.contains(document.activeElement))) field.current?.focus(); wasPending.current = pending; }, [pending]);
  return <form className="agent-composer" onSubmit={event => { event.preventDefault(); onSend(); }}>
    <textarea ref={field} aria-label="Message à l’agent" placeholder={`Écris à ${agent.name}…`} rows={2} value={text} onChange={event => onText(event.target.value)} maxLength={20000} disabled={pending} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); onSend(); } }} />
    {pending ? <button type="button" className="agent-send is-stop" aria-label="Arrêter la réponse" title="Arrêter la réponse" onClick={onStop}><Square size={15} fill="currentColor" /></button>
      : <button type="submit" className="agent-send" aria-label="Envoyer le message" title={title} disabled={!text.trim()}><Send size={18} /></button>}
  </form>;
}
