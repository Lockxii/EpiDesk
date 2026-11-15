import { invoke, isTauri } from '@tauri-apps/api/core';
import { workspaceSchema } from './model';
import type { Workspace, Agent, Conversation } from './model';
export const native = isTauri();
export async function loadData(): Promise<Workspace|null> {
  const value = native ? await invoke('load_workspace') : JSON.parse(localStorage.getItem('epidesk-workspace') || 'null');
  return value === null ? null : workspaceSchema.parse(value);
}
export async function persistData(data:Workspace) { const clean=workspaceSchema.parse(data); if(native) await invoke('save_workspace',{data:JSON.stringify(clean)}); else localStorage.setItem('epidesk-workspace',JSON.stringify(clean)); }
export async function openLink(url:string) {
  const value=new URL(url); if(!['https:','http:'].includes(value.protocol) || value.username || value.password) throw new Error('Lien web invalide');
  if(native) await invoke('open_link',{url:value.href}); else window.open(value.href,'_blank','noopener,noreferrer');
}
export const openFolder = (path:string) => native ? invoke('open_directory',{path}) : Promise.reject(new Error('Disponible dans l’application de bureau'));
export const pickFolder = () => native ? invoke<string|null>('pick_directory') : Promise.resolve(null);
export async function exportData(data:Workspace) {
  if(native) return invoke<boolean>('export_workspace',{data:JSON.stringify(workspaceSchema.parse(data),null,2)});
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'})); const a=document.createElement('a');a.href=url;a.download='EpiDesk-sauvegarde.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return true;
}
export async function importData(): Promise<Workspace|null> {
  if(!native) throw new Error('Utilise le sélecteur de fichier');
  const value=await invoke('import_workspace'); return value===null?null:workspaceSchema.parse(value);
}
export async function setAgentKey(agent:Agent,key:string) { if(!native) throw new Error('Ouvre EpiDesk pour utiliser le coffre système'); await invoke('set_agent_key',{agent,key}); }
export const keyStatus = (agent:Agent) => native ? invoke<boolean>('agent_key_status',{agent}) : Promise.resolve(false);
export const deleteAgentKey = (agent:Agent) => native ? invoke<void>('delete_agent_key',{agent}) : Promise.resolve();
export const fetchModels = (agent:Agent) => native ? invoke<string[]>('agent_models',{agent}) : Promise.reject(new Error('Connexion disponible dans EpiDesk'));
export const accountProviders = ['openai','anthropic','gemini'] as const;
export const accountTools = { openai:{tool:'Codex',account:'ton compte ChatGPT',install:'https://developers.openai.com/codex/cli'}, anthropic:{tool:'Claude Code',account:'ton compte Claude (Pro ou Max)',install:'https://docs.anthropic.com/en/docs/claude-code/setup'}, gemini:{tool:'Gemini CLI',account:'ton compte Google',install:'https://github.com/google-gemini/gemini-cli'} } as const;
export const usesAccount = (agent:Agent) => agent.connection==='account' && (accountProviders as readonly string[]).includes(agent.provider);
export type AccountStatus = { installed:boolean; tool:string; version:string; logged_in:boolean|null; detail:string };
export const accountStatus = (provider:Agent['provider']) => native ? invoke<AccountStatus>('account_status',{provider}) : Promise.reject(new Error('Disponible dans l’application de bureau'));
export const accountLogin = (provider:Agent['provider']) => native ? invoke('account_login',{provider}) : Promise.reject(new Error('Disponible dans l’application de bureau'));
function accountPrompt(agent:Agent,messages:Conversation['messages']){
  const transcript=messages.map(message=>`${message.role==='user'?'Utilisateur':'Assistant'} :\n${message.content}`).join('\n\n');
  return [agent.system.trim()?`Instructions :\n${agent.system.trim()}`:'','Conversation :',transcript,'Réponds uniquement au dernier message de l’utilisateur, sans utiliser d’outils ni modifier de fichiers.'].filter(Boolean).join('\n\n');
}
export const sendChat = (agent:Agent,messages:Conversation['messages']) => !native ? Promise.reject(new Error('Ouvre l’application de bureau pour discuter avec tes agents'))
  : usesAccount(agent) ? invoke<string>('account_chat',{provider:agent.provider,model:agent.model,prompt:accountPrompt(agent,messages)})
  : invoke<string>('agent_chat',{agent,messages:messages.map(({role,content})=>({role,content}))});
export const errorText = (e:unknown) => e instanceof Error ? e.message : String(e);
export async function exportCalendar(content:string) {
  if(native) return invoke<boolean>('export_calendar',{content});
  const url=URL.createObjectURL(new Blob([content],{type:'text/calendar;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='EpiDesk-calendrier.ics';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return true;
}

// Ticket attachments. Desktop: files copied in the app data folder. Web preview: small inline files.
export type StoredAttachment = { name: string; size: number; stored: string };
export const pickAttachments = () => native ? invoke<StoredAttachment[]>('add_attachments') : Promise.resolve(null);
export const openAttachment = (stored: string) => invoke('open_attachment', { stored });
export const removeAttachment = (stored: string) => native && stored ? invoke('remove_attachment', { stored }).catch(() => undefined) : Promise.resolve();
export const exportAttachment = (stored: string, name: string) => invoke<boolean>('export_attachment', { stored, name });
