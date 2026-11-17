import { Channel, invoke, isTauri } from '@tauri-apps/api/core';
import { workspaceSchema } from './model';
import type { Workspace, Agent, Conversation } from './model';
import { initMedia, readMedia, storeMedia } from './media';
import { externalizeNoteImages, inlineNoteImages, noteMediaNames } from './rich-note';
export const native = isTauri();
export async function loadData(): Promise<Workspace|null> {
  const value = native ? await invoke('load_workspace') : JSON.parse(localStorage.getItem('epidesk-workspace') || 'null');
  if (native) await initMedia().catch(() => {});
  return value === null ? null : workspaceSchema.parse(value);
}
export async function persistData(data:Workspace) { const clean=workspaceSchema.parse(data); if(native) await invoke('save_workspace',{data:JSON.stringify(clean)}); else localStorage.setItem('epidesk-workspace',JSON.stringify(clean)); }
/** Desktop: moves the images still inline in notes to files (old workspaces, imports). With `clean`, also sends the files nothing references to the bin. */
export async function prepareWorkspace(value:Workspace,clean=false):Promise<Workspace> {
  if(!native) return value;
  try {
    await initMedia();
    // The sweep runs first, on what the saved workspace references: files added afterwards (migration below, new images) are never in its way.
    if(clean) await invoke('clean_files',{media:[...new Set(value.notes.flatMap(note=>noteMediaNames(note.body)))],attachments:[...new Set(value.tickets.flatMap(ticket=>ticket.attachments.map(file=>file.stored).filter(Boolean)))]}).catch(()=>{});
    let changed=false; const notes:Workspace['notes']=[];
    for(const note of value.notes) {
      const body=note.format==='html'&&note.body.includes('data:image/')?await externalizeNoteImages(note.body,storeMedia):note.body;
      if(body!==note.body) changed=true;
      notes.push(body===note.body?note:{...note,body});
    }
    return changed?{...value,notes}:value;
  } catch { return value; }
}
/** An exported workspace carries its note images inline, so it can be restored on another computer. */
async function selfContained(data:Workspace):Promise<Workspace> {
  if(!native||!data.notes.some(note=>note.body.includes('data-media='))) return data;
  const cache=new Map<string,Promise<string>>();
  const read=(name:string)=>{let task=cache.get(name);if(!task){task=readMedia(name);cache.set(name,task);}return task;};
  return {...data,notes:await Promise.all(data.notes.map(async note=>note.body.includes('data-media=')?{...note,body:await inlineNoteImages(note.body,read)}:note))};
}
export async function openLink(url:string) {
  const value=new URL(url); if(!['https:','http:'].includes(value.protocol) || value.username || value.password) throw new Error('Lien web invalide');
  if(native) await invoke('open_link',{url:value.href}); else window.open(value.href,'_blank','noopener,noreferrer');
}
export const openFolder = (path:string) => native ? invoke('open_directory',{path}) : Promise.reject(new Error('Disponible dans l’application de bureau'));
export const pickFolder = () => native ? invoke<string|null>('pick_directory') : Promise.resolve(null);
function download(content:string,type:string,name:string){const url=URL.createObjectURL(new Blob([content],{type}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return true;}
export async function exportData(data:Workspace) {
  if(native) return invoke<boolean>('export_workspace',{data:JSON.stringify(workspaceSchema.parse(await selfContained(data)),null,2)});
  return download(JSON.stringify(data,null,2),'application/json','EpiDesk-sauvegarde.json');
}
export async function importData(): Promise<Workspace|null> {
  if(!native) throw new Error('Utilise le sélecteur de fichier');
  const value=await invoke('import_workspace'); return value===null?null:workspaceSchema.parse(value);
}
// Dated copies kept by the desktop app (one per day, ten days) plus the state from before the current session.
export type Backup = { name:string; size:number; modified:number };
export const listBackups = () => native ? invoke<Backup[]>('list_backups') : Promise.resolve([]);
export const readBackup = async (name:string) => workspaceSchema.parse(await invoke('read_backup',{name}));
export async function setAgentKey(agent:Agent,key:string) { if(!native) throw new Error('Ouvre EpiDesk pour utiliser le coffre système'); await invoke('set_agent_key',{agent,key}); }
export const keyStatus = (agent:Agent) => native ? invoke<boolean>('agent_key_status',{agent}) : Promise.resolve(false);
export const deleteAgentKey = (agent:Agent) => native && agent.provider!=='local' ? invoke<void>('delete_agent_key',{agent}) : Promise.resolve();
export const fetchModels = (agent:Agent) => native ? invoke<string[]>('agent_models',{agent}) : Promise.reject(new Error('Connexion disponible dans EpiDesk'));
export const accountProviders = ['openai','anthropic','gemini'] as const;
export const accountTools = { openai:{tool:'Codex',account:'ton compte ChatGPT',install:'https://developers.openai.com/codex/cli'}, anthropic:{tool:'Claude Code',account:'ton compte Claude (Pro ou Max)',install:'https://docs.anthropic.com/en/docs/claude-code/setup'}, gemini:{tool:'Gemini CLI',account:'ton compte Google',install:'https://github.com/google-gemini/gemini-cli'} } as const;
export const usesAccount = (agent:Agent) => agent.connection==='account' && (accountProviders as readonly string[]).includes(agent.provider);
export type AccountStatus = { installed:boolean; tool:string; version:string; logged_in:boolean|null; detail:string };
export const accountStatus = (provider:Agent['provider']) => native ? invoke<AccountStatus>('account_status',{provider}) : Promise.reject(new Error('Disponible dans l’application de bureau'));
export const accountLogin = (provider:Agent['provider']) => native ? invoke('account_login',{provider}) : Promise.reject(new Error('Disponible dans l’application de bureau'));
/** A message as the model server receives it. Tool use adds assistant messages carrying `tool_calls` and `tool` messages answering them. */
export type WireMessage = { role:'user'|'assistant'|'tool'; content:string; tool_calls?:{id:string;type:'function';function:{name:string;arguments:string}}[]; tool_call_id?:string };
export type ToolCall = { id:string; name:string; arguments:string };
function accountPrompt(agent:Agent,messages:Pick<Conversation['messages'][number],'role'|'content'>[]){
  const transcript=messages.map(message=>`${message.role==='user'?'Utilisateur':'Assistant'} :\n${message.content}`).join('\n\n');
  return [agent.system.trim()?`Instructions :\n${agent.system.trim()}`:'','Conversation :',transcript,'Réponds uniquement au dernier message de l’utilisateur, sans utiliser d’outils ni modifier de fichiers.'].filter(Boolean).join('\n\n');
}
// Streamed answers: `onEvent` receives each piece of text as it is written. Account tools (Codex, Claude Code, Gemini CLI) answer in one piece.
// `thinking` events carry the model's reasoning when it reasons before answering. With `tools`, an answer may end with tool calls to run.
export type ChatEvent = { type:'status'; text:string } | { type:'delta'; text:string } | { type:'thinking'; text:string } | { type:'tool'; name:string; size:number };
export type ChatOutcome = { text:string; cancelled:boolean; tool_calls:ToolCall[] };
/** `choice: 'required'` makes the model answer with a call to one of `tools` (used with a single tool the user asked for). */
export function streamChat(agent:Agent,messages:WireMessage[],request:string,onEvent:(event:ChatEvent)=>void,tools?:unknown[],choice?:'required'):Promise<ChatOutcome> {
  if(!native) return Promise.reject(new Error('Ouvre l’application de bureau pour discuter avec tes agents'));
  if(usesAccount(agent)) return invoke<string>('account_chat',{provider:agent.provider,model:agent.model,prompt:accountPrompt(agent,messages.filter(message=>message.role!=='tool') as {role:'user'|'assistant';content:string}[])}).then(text=>({text,cancelled:false,tool_calls:[]}));
  const channel=new Channel<ChatEvent>(); channel.onmessage=onEvent;
  return invoke<ChatOutcome>('agent_chat_stream',{agent,messages,request,tools:tools?.length?tools:null,toolChoice:tools?.length&&choice?choice:null,onEvent:channel}).then(outcome=>({...outcome,tool_calls:outcome.tool_calls??[]}));
}
// Files an agent may reach through its tools: always a root folder plus a path inside it (checked again on the desktop side).
export type FileEntry = { name:string; dir:boolean; size:number };
export type FoundFile = { root:string; path:string; line:number|null; text:string|null };
export const agentArtifactsDir = () => native ? invoke<string>('agent_artifacts_dir') : desktopOnly<string>();
export const agentList = (root:string,relative:string) => invoke<FileEntry[]>('agent_list',{root,relative});
export const agentFind = (roots:string[],query:string,content:boolean) => invoke<FoundFile[]>('agent_find',{roots,query,content});
export const agentRead = (root:string,relative:string) => invoke<{content:string;truncated:boolean;size:number}>('agent_read',{root,relative});
export const agentWrite = (root:string,relative:string,content:string) => invoke<{created:boolean;path:string}>('agent_write',{root,relative,content});
export const agentEdit = (root:string,relative:string,find:string,replace:string) => invoke<{path:string}>('agent_edit',{root,relative,find,replace});
export const agentAppend = (root:string,relative:string,content:string) => invoke<{created:boolean;path:string}>('agent_append',{root,relative,content});
export const agentMkdir = (root:string,relative:string) => invoke<boolean>('agent_mkdir',{root,relative});
export const agentMove = (root:string,relative:string,toRoot:string,toRelative:string) => invoke<string>('agent_move',{root,relative,toRoot,toRelative});
export const agentCopy = (root:string,relative:string,toRoot:string,toRelative:string) => invoke<string>('agent_copy',{root,relative,toRoot,toRelative});
/** Sends the file or folder to the system's recycle bin. */
export const agentDelete = (root:string,relative:string) => invoke<void>('agent_delete',{root,relative});
// A command line run in a folder the agent may reach; only called once the user allowed that exact command.
export type RunResult = { code:number|null; output:string; timed_out:boolean; stopped:boolean; seconds:number };
export const agentRun = (root:string,relative:string,command:string,request:string) => invoke<RunResult>('agent_run',{root,relative,command,request});
export const agentRunStop = (request:string) => native ? invoke('agent_run_stop',{request}).then(()=>undefined,()=>undefined) : Promise.resolve();
// Internet for agents: public pages only, checked on the desktop side.
export type WebHit = { title:string; url:string; snippet:string };
export type WebPage = { url:string; title:string; text:string; truncated:boolean };
export const webSearch = (query:string) => invoke<WebHit[]>('web_search',{query});
export const webRead = (url:string) => invoke<WebPage>('web_read',{url});
export const webWikipedia = (query:string,lang?:string) => invoke<{title:string;url:string;extract:string}[]>('web_wikipedia',{query,lang:lang??null});
// Images: found on catalogues of freely licensed works or made on request, kept in the agents' documents; shown from the disk as a data address.
export type ImageHit = { title:string; url:string; page:string; license:string; creator:string };
export const webImages = (query:string) => invoke<ImageHit[]>('web_images',{query});
export const webImageSave = (url:string,name:string) => invoke<{root:string;path:string;size:number}>('web_image_save',{url,name});
export const agentImage = (root:string,relative:string) => native ? invoke<string>('agent_image',{root,relative}) : desktopOnly<string>();
/** Writes a PDF made here (base64); nothing else is accepted on the desktop side. */
export const agentWriteBytes = (root:string,relative:string,data:string) => invoke<{created:boolean;path:string}>('agent_write_bytes',{root,relative,data});
/** Resolves to false when the file, of a kind that could run when opened, was shown in its folder instead. */
export const agentOpen = (root:string,relative:string,reveal=false) => native ? invoke<boolean>('agent_open',{root,relative,reveal}) : desktopOnly<boolean>();
export const cancelChat = (request:string) => native ? invoke('cancel_chat',{request}).then(()=>undefined,()=>undefined) : Promise.resolve();
// Local model run by llama-server (started on demand by the desktop app).
export type LocalStatus = { server:string|null; version:string; models:{name:string;size:number}[]; running:string|null; download:{name:string;received:number;total:number}|null; folder:string };
export const localModels = [
  { file:'Ternary-Bonsai-2-9B-Q2_0.gguf', name:'Bonsai 2 · 9B', size:2.56e9, detail:'2,6 Go · fonctionne avec llama.cpp standard (b11556 ou plus récent)' },
  { file:'Ternary-Bonsai-2-9B-PQ2_0.gguf', name:'Bonsai 2 · 9B (PQ2_0)', size:2.42e9, detail:'2,4 Go · plus rapide, demande la version PrismML de llama.cpp' },
] as const;
export const localLinks = { model:'https://huggingface.co/prism-ml/Ternary-Bonsai-2-9B-gguf', engine:'https://github.com/PrismML-Eng/llama.cpp/releases/latest', upstream:'https://github.com/ggml-org/llama.cpp/releases' } as const;
function desktopOnly<T=never>():Promise<T> { return Promise.reject(new Error('Disponible dans l’application de bureau')); }
export const localStatus = () => native ? invoke<LocalStatus>('local_status') : desktopOnly();
export const localChooseServer = () => native ? invoke<string|null>('local_choose_server') : desktopOnly();
export const localDownload = (file:string) => native ? invoke<void>('local_download',{file}) : desktopOnly();
export const localCancelDownload = () => native ? invoke<void>('local_cancel_download') : Promise.resolve();
export const localDeleteModel = (name:string) => native ? invoke<void>('local_delete_model',{name}) : desktopOnly();
export const localOpenModels = () => native ? invoke<void>('local_open_models') : desktopOnly();
export const localStop = () => native ? invoke<void>('local_stop') : Promise.resolve();
export const errorText = (e:unknown) => e instanceof Error ? e.message : String(e);
// System notification from the desktop app; silent in the web preview.
/** Icons of applications seen by the activity tracking, by name, each as a `data:` address of a PNG (desktop app only). */
export const appIcons = (names:string[]) => native ? invoke<Record<string,string>>('app_icons',{names}) : Promise.resolve({} as Record<string,string>);
export function notify(title:string,body:string){ if(native) void invoke('notify',{title,body}).catch(()=>{}); }
export async function exportCalendar(content:string) {
  if(native) return invoke<boolean>('export_calendar',{content});
  return download(content,'text/calendar;charset=utf-8','EpiDesk-calendrier.ics');
}
/** Desktop: asks for an .ics file and returns its text (null when cancelled). The web preview uses a file input instead. */
export const pickCalendar = () => native ? invoke<string|null>('import_calendar') : Promise.resolve(null);
export async function exportText(name:string,extension:'md'|'txt'|'html',content:string) {
  if(native) return invoke<boolean>('export_text',{name,extension,content});
  return download(content,extension==='md'?'text/markdown;charset=utf-8':extension==='html'?'text/html;charset=utf-8':'text/plain;charset=utf-8',`${name.replace(/[\\/:*?"<>|]/g,'').trim()||'EpiDesk'}.${extension}`);
}

// Ticket attachments. Desktop: files copied in the app data folder. Web preview: small inline files.
export type StoredAttachment = { name: string; size: number; stored: string };
export const pickAttachments = () => native ? invoke<StoredAttachment[]>('add_attachments') : Promise.resolve(null);
export const openAttachment = (stored: string) => invoke('open_attachment', { stored });
export const removeAttachment = (stored: string) => native && stored ? invoke('remove_attachment', { stored }).catch(() => undefined) : Promise.resolve();
export const exportAttachment = (stored: string, name: string) => invoke<boolean>('export_attachment', { stored, name });
