// Chat panel that floats over any page (Ctrl+J): same agents and conversations as the Agents page.
import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Maximize2, MessagesSquare, Minimize2, Plus, X } from 'lucide-react';
import { usesAccount } from './bridge';
import { sendChatMessage, sharedContext, stopChat, useChats } from './chat';
import type { Mention } from './mentions';
import { agentEffort, Composer, NEW_AGENT, Transcript } from './ChatParts';
import { providerInfo } from './model';
import { useStore } from './store';
import { Button, IconButton } from './ui';
import './agents.css';

// Reopening the panel during the same session shows the conversation that was left.
let lastConversation: string | null = null;
export function QuickChat({ onClose, onExpand }: { onClose: () => void; onExpand: (agentId: string, conversationId: string | null) => void }) {
  const { data, update, toast, current } = useStore(), { running, failures } = useChats();
  // The panel can take most of the window; the choice is remembered.
  const [large, setLarge] = useState(() => { try { return localStorage.getItem('epidesk.chat-large') === '1'; } catch { return false; } });
  const [agentId, setAgentId] = useState(() => { try { return localStorage.getItem('epidesk.chat-agent') || ''; } catch { return ''; } });
  const [conversationId, setConversationId] = useState<string | null>(lastConversation), [text, setText] = useState(''), [projectId, setProjectId] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const agent = data.agents.find(item => item.id === agentId) ?? data.agents.find(item => item.provider === 'local') ?? data.agents[0];
  const conversation = data.conversations.find(item => item.id === conversationId && item.agentId === agent?.id);
  const request = agent ? running.get(agent.id) : undefined, writing = request && request.conversationId === conversation?.id ? request : undefined;
  useEffect(() => { lastConversation = conversationId; }, [conversationId]);
  useEffect(() => { input.current?.focus(); }, [agent?.id]);
  const choose = (id: string) => { if (id === NEW_AGENT) { onExpand(NEW_AGENT, String(Date.now())); return; } setAgentId(id); setConversationId(null); setText(''); try { localStorage.setItem('epidesk.chat-agent', id); } catch { /* facultatif */ } };
  const project = data.projects.find(item => item.id === projectId);
  const send = (retry = false, mentions: Mention[] = []) => {
    if (!agent || request || (!retry && !text.trim())) return;
    if (!agent.model.trim() && !usesAccount(agent)) { toast('Choisis un modèle pour cet agent', true); onExpand(agent.id, null); return; }
    const id = sendChatMessage({ agent, conversation, text, context: sharedContext(data, project ? project.id : '', mentions), retry, data, current, update, toast });
    if (id) { setConversationId(id); if (!retry) setText(''); }
  };
  return <aside className={`quick-chat ${large ? 'is-large' : ''}`} role="dialog" aria-label="Chat rapide" onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) { event.stopPropagation(); onClose(); } }}>
    <header className="quick-chat-head"><MessagesSquare size={16} />
      <strong>{conversation?.title || agent?.name || 'Chat rapide'}</strong>
      <span className="spacer" />
      {agent && <IconButton label="Nouvelle discussion" disabled={!!request} onClick={() => { setConversationId(null); setText(''); input.current?.focus(); }}><Plus size={16} /></IconButton>}
      <IconButton label={large ? 'Réduire le chat' : 'Agrandir le chat'} onClick={() => setLarge(value => { try { localStorage.setItem('epidesk.chat-large', value ? '0' : '1'); } catch { /* facultatif */ } return !value; })}>{large ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</IconButton>
      {agent && <IconButton label="Ouvrir dans la page Agents" onClick={() => onExpand(agent.id, conversation?.id ?? null)}><ExternalLink size={15} /></IconButton>}
      <IconButton label="Fermer le chat rapide" onClick={onClose}><X size={17} /></IconButton>
    </header>
    {agent ? <>
      <Transcript agent={agent} conversation={conversation} pending={writing} busy={!!request} failure={conversation ? failures.get(conversation.id) : undefined} onRetry={() => send(true)} reduceMotion={data.settings.reduceMotion}
        empty={<div className="quick-chat-empty"><strong>{agent.name}</strong><span>{agent.provider === 'local' ? 'Modèle local' : providerInfo[agent.provider].name}</span></div>} />
      <Composer agent={agent} agents={data.agents} onAgent={choose} text={text} onText={setText} pending={!!request} onSend={mentions => send(false, mentions)} onStop={() => stopChat(agent.id)} input={input} title="Entrée pour envoyer, Maj + Entrée pour une nouvelle ligne"
        effort={agentEffort(agent, update)} projects={data.projects} projectId={project ? projectId : ''} onProject={setProjectId} />
    </> : <div className="quick-chat-empty"><strong>Aucun agent</strong><span>Ajoute Bonsai en local ou un autre agent pour discuter ici.</span><Button variant="primary" onClick={() => onExpand('', null)}><Plus size={15} />Ajouter un agent</Button></div>}
  </aside>;
}
