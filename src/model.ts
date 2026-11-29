import { z } from 'zod';

const text = (n = 200) => z.string().max(n);
const id = text(100).min(1);
const date = z.string().refine(s => s === '' || /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(new Date(s + 'T12:00:00Z').getTime()) && new Date(s+'T12:00:00Z').toISOString().slice(0,10)===s, 'Date invalide');
const hex = z.string().regex(/^#[\da-fA-F]{6}$/);
export const projectSchema = z.object({id, name:text(100).min(1), description:text(3000), color:hex, icon:z.enum(['code','terminal','globe','layers','shield','cpu']),iconMode:z.enum(['auto','manual']).default('auto'), status:z.enum(['idea','active','done']), due:date, tags:z.array(text(30)).max(12), repo:text(2000), folder:text(2000), createdAt:text(50)});
export const attachmentSchema = z.object({id,kind:z.enum(['file','link']),name:text(200).min(1),size:z.number().min(0).max(200*1024*1024).default(0),type:text(120).default(''),stored:text(300).default(''),url:text(2048).default(''),data:z.string().max(1_500_000).default(''),at:text(50).default('')});
export const ticketSchema = z.object({id, title:text(200).min(1), description:text(5000), projectId:text(100), status:id, priority:id, due:date, createdAt:text(50),color:z.union([hex,z.literal('')]).default(''),labels:z.array(text(40)).max(12).default([]),order:z.number().finite().default(0),checklist:z.array(z.object({id,text:text(300),done:z.boolean()})).max(100).default([]),comments:z.array(z.object({id,body:text(5000).min(1),author:text(70),at:text(50)})).max(500).default([]),attachments:z.array(attachmentSchema).max(30).default([])});
export const noteSchema = z.object({id,title:text(160).min(1),body:text(40_000_000),format:z.enum(['plain','html']).default('plain'),pinned:z.boolean(),updatedAt:text(50),tags:z.array(text(30)).max(12).default([])});
export const eventSchema = z.object({id,title:text(160).min(1),date:date.refine(s=>s!==''),time:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),duration:z.number().int().min(5).max(1440),kind:z.enum(['personal','deadline','campus']),location:text(300),color:z.union([hex,z.literal('')]).default(''),series:text(100).default('')});
export const efforts = ['off','low','medium','high','max'] as const;
export type Effort = typeof efforts[number];
export const modes = ['chat','plan','code','yolo'] as const;
export type Mode = typeof modes[number];
export const permissions = ['write','delete','run','urls'] as const;
export type Permission = typeof permissions[number];
export const agentSchema = z.object({id,name:text(60).min(1),provider:z.enum(['openai','anthropic','gemini','ollama','compatible','local']),endpoint:text(2048).min(1),model:text(150),system:text(20000),color:hex,connection:z.enum(['api','account']).default('api'),thinking:z.boolean().default(false),workspace:z.boolean().optional(),
  // Tools: undefined follows the provider (on for the local model). `folders` are extra folders the agent may read and write, `autoWrite` skips the confirmation before changing a file.
  tools:z.boolean().optional(),folders:z.array(text(1000)).max(10).default([]),autoWrite:z.boolean().default(false),
  // `effort`: how much the model reasons before answering (undefined: the old `thinking` switch for the local model, the provider's default otherwise).
  // `web`: internet search and page reading (undefined: on with tools). `commands`: may run command lines, each one confirmed by the user (off unless set).
  effort:z.enum(efforts).optional(),web:z.boolean().optional(),commands:z.boolean().optional(),
  // `mode`: what the agent does with a message (undefined: code). chat = talks and reads, plan = reads then proposes a checklist, code = acts and asks
  // before what matters, yolo = acts with every permission. `allow`: what it does without asking in code mode, besides `autoWrite` for files.
  mode:z.enum(modes).optional(),allow:z.array(z.enum(permissions)).max(4).optional()});
// What an agent did during an answer (shown under the message) and, when it reasons first, its reasoning.
export const stepSchema = z.object({tool:text(40),label:text(400),ok:z.boolean(),root:text(1000).optional(),path:text(1000).optional(),args:text(1200).optional(),result:text(600).optional(),url:text(2048).optional(),
  // Something to show in the answer besides text (a plan to tick, a card, revision cards, a chart, an image), as JSON.
  block:text(12_000).optional()});
export const conversationSchema = z.object({id,agentId:id,title:text(120),messages:z.array(z.object({id,role:z.enum(['user','assistant']),content:text(100_000),at:text(50),thinking:text(20_000).optional(),steps:z.array(stepSchema).max(80).optional()})).max(500),updatedAt:text(50)});
// A reminder announced on the computer at its time, and a checklist to tick (written by hand or by an agent); `notified` says the announcement was made.
const moment = z.string().regex(/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/);
export const reminderSchema = z.object({id,title:text(160).min(1),at:moment,note:text(300).default(''),projectId:text(100).default(''),done:z.boolean().default(false),notified:z.boolean().default(false),createdAt:text(50).default('')});
export const checklistSchema = z.object({id,title:text(160).min(1),items:z.array(z.object({id,text:text(300).min(1),done:z.boolean()})).max(100),projectId:text(100).default(''),remindAt:z.union([moment,z.literal('')]).default(''),notified:z.boolean().default(false),createdAt:text(50).default(''),source:z.enum(['agent','manual']).default('manual')});
const sessionSchema = z.object({id,projectId:text(100),minutes:z.number().min(1).max(180),at:text(50),bonusXp:z.number().int().min(0).max(100).optional()});
export const resourceIcons = ['auto','letter','link','globe','code','book','graduation','sparkles','video','music','folder','calendar','mail','chat','tool','star'] as const;
export const resourceSchema = z.object({id,name:text(80).min(1),url:text(2048),category:text(40).min(1),color:z.union([hex,z.literal('')]).default(''),icon:z.enum(resourceIcons).default('auto'),note:text(160).default(''),pinned:z.boolean().default(false)});
export const bannerPresets = ['epitech','aurora','sunset','night','ocean','mono'] as const;
const imageData = z.string().max(1_600_000).refine(s=>!s || /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(s));
export const defaultProfileBanner = {kind:'color' as 'color'|'gradient'|'image',preset:'epitech' as typeof bannerPresets[number],image:'',position:50};
export const profileSchema = z.object({name:text(70),handle:text(60),email:text(150),bio:text(220),campus:text(60),course:text(80),startDate:date,github:text(2000),website:text(2000),skills:z.array(text(40)).max(20),avatar:z.string().max(1_500_000).refine(s=>!s || /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(s)),cover:z.enum(['blue','green','coral','pink']),banner:z.object({kind:z.enum(['color','gradient','image']),preset:z.enum(bannerPresets),image:imageData,position:z.number().min(0).max(100)}).default(defaultProfileBanner)});
export const defaultBanner = {kind:'none' as 'none'|'gradient'|'image',preset:'epitech' as typeof bannerPresets[number],image:'',position:50,height:'medium' as 'small'|'medium'|'large'};
export const defaultDashboard = {stats:true,projects:true,agenda:true,tasks:true,week:true};
const bannerSchema = z.object({kind:z.enum(['none','gradient','image']),preset:z.enum(bannerPresets),image:z.string().max(1_600_000).refine(s=>!s || /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(s)),position:z.number().min(0).max(100),height:z.enum(['small','medium','large'])});
export const settingsSchema = z.object({theme:z.enum(['dark','light','system']),reduceMotion:z.boolean(),focusMinutes:z.number().int().min(1).max(180),breakMinutes:z.number().int().min(1).max(60),weeklyGoal:z.number().int().min(30).max(3000),
  accent:hex.default('#013AFB'),radius:z.enum(['compact','normal','round']).default('normal'),greeting:text(80).default(''),
  banner:bannerSchema.default(defaultBanner),dashboard:z.object({stats:z.boolean(),projects:z.boolean(),agenda:z.boolean(),tasks:z.boolean(),week:z.boolean()}).default(defaultDashboard),
  longBreakMinutes:z.number().int().min(1).max(90).default(15),longBreakEvery:z.number().int().min(2).max(12).default(4),autoBreak:z.boolean().default(false),focusSound:z.boolean().default(true),
  agendaView:z.enum(['day','week','month']).default('week'),agendaWeekends:z.boolean().default(true),agendaStartHour:z.number().int().min(0).max(20).default(8),
  font:text(40).default('poppins'),notesFont:text(40).default('same'),notesSize:z.enum(['small','normal','large']).default('normal'),notesWidth:z.enum(['narrow','normal','wide']).default('normal'),spellcheck:z.boolean().default(true),
  density:z.enum(['compact','normal','comfortable']).default('normal'),startPage:z.enum(['dashboard','projects','tickets','agenda','notes','agents','focus','resources','progression','reminders']).default('dashboard'),linksView:z.enum(['grid','list']).default('grid'),
  ticketCard:z.object({project:z.boolean(),labels:z.boolean(),description:z.boolean(),priority:z.boolean(),counts:z.boolean()}).default({project:true,labels:true,description:false,priority:true,counts:true}),trackAlways:z.boolean().default(false),notifications:z.boolean().default(true)});
export const academicsSchema = z.object({semester:z.string().max(60),officialGpa:z.number().min(0).max(4).nullable(),modules:z.array(z.object({id,title:z.string().min(1).max(120),credits:z.number().min(1).max(60),grade:z.number().min(0).max(4).nullable()})).max(500)});
const appUsage = z.object({name:z.string().max(120),seconds:z.number().finite().min(0).max(86400)});
// Last 90 days of per-application time, kept locally for the activity map (names and durations only).
export const activitySchema = z.object({enabled:z.boolean().default(false),day:z.string().max(10),apps:z.array(appUsage).max(300),history:z.array(z.object({day:z.string().max(10),apps:z.array(appUsage).max(60)})).max(90).default([])});
export const defaultBoard = {columns:[{id:'todo',name:'À faire',color:'#929bad',done:false},{id:'doing',name:'En cours',color:'#4778ff',done:false},{id:'review',name:'En revue',color:'#ad83ee',done:false},{id:'blocked',name:'Bloqué',color:'#ef8d63',done:false},{id:'done',name:'Terminé',color:'#3bb990',done:true}],priorities:[{id:'low',name:'Basse',color:'#8b95a8'},{id:'medium',name:'Normale',color:'#e6b85c'},{id:'high',name:'Haute',color:'#ef8069'}],colors:['#013AFB','#00c68a','#ff6849','#bc74e9','#7b9cff','#e6b85c']};
export const boardSchema=z.object({columns:z.array(z.object({id,name:text(40).min(1),color:hex,done:z.boolean()})).min(1).max(20),priorities:z.array(z.object({id,name:text(40).min(1),color:hex})).min(1).max(12),colors:z.array(hex).min(1).max(24)});
const baseSchema = z.object({version:z.literal(1),board:boardSchema.default(defaultBoard),activity:activitySchema.default({enabled:false,day:"",apps:[],history:[]}),academics:academicsSchema.default({semester:"Semestre 1",officialGpa:null,modules:[]}),profile:profileSchema,settings:settingsSchema,projects:z.array(projectSchema).max(3000),tickets:z.array(ticketSchema).max(15000),notes:z.array(noteSchema).max(3000),events:z.array(eventSchema).max(5000),agents:z.array(agentSchema).max(100),conversations:z.array(conversationSchema).max(1000),sessions:z.array(sessionSchema).max(20000),resources:z.array(resourceSchema).max(500),reminders:z.array(reminderSchema).max(2000).default([]),checklists:z.array(checklistSchema).max(500).default([])});
export const workspaceSchema = baseSchema.superRefine((data,ctx)=>{
  for(const key of ['projects','tickets','notes','events','agents','conversations','sessions','resources','reminders','checklists'] as const){
    const ids=data[key].map(x=>x.id); if(new Set(ids).size!==ids.length) ctx.addIssue({code:'custom',message:`Identifiants dupliqués : ${key}`});
  }
  const projects=new Set(data.projects.map(p=>p.id));
  if(data.tickets.some(t=>t.projectId && !projects.has(t.projectId))) ctx.addIssue({code:'custom',message:'Un ticket référence un projet absent'});
  const agents=new Set(data.agents.map(a=>a.id));
  if(data.conversations.some(c=>!agents.has(c.agentId))) ctx.addIssue({code:'custom',message:'Une conversation référence un agent absent'});
  const moduleIds=data.academics.modules.map(m=>m.id);
  if(new Set(moduleIds).size!==moduleIds.length)ctx.addIssue({code:'custom',message:'Identifiants de modules dupliqués'});
  for(const items of [data.board.columns,data.board.priorities])if(new Set(items.map(x=>x.id)).size!==items.length)ctx.addIssue({code:'custom',message:'Identifiants du tableau dupliqués'});
  if(data.tickets.some(t=>!data.board.columns.some(c=>c.id===t.status)||!data.board.priorities.some(p=>p.id===t.priority)))ctx.addIssue({code:'custom',message:'Un ticket utilise un état ou une priorité absent'});
});
export type Workspace = z.infer<typeof baseSchema>;
export type Project = z.infer<typeof projectSchema>;
export type Ticket = z.infer<typeof ticketSchema>;
export type Note = z.infer<typeof noteSchema>;
export type CalendarEvent = z.infer<typeof eventSchema>;
export type Agent = z.infer<typeof agentSchema>;
export type Conversation = z.infer<typeof conversationSchema>;
export type Step = z.infer<typeof stepSchema>;
export type Resource = z.infer<typeof resourceSchema>;
export type Reminder = z.infer<typeof reminderSchema>;
export type Checklist = z.infer<typeof checklistSchema>;
export type Page = 'dashboard'|'projects'|'tickets'|'agenda'|'notes'|'agents'|'focus'|'resources'|'progression'|'reminders'|'profile'|'settings';
export const uid = () => crypto.randomUUID();
export const now = () => new Date().toISOString();
export const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
/** A moment as it is stored (AAAA-MM-JJTHH:MM, local time), and the same in words: « demain à 18:00 », « lundi 23 novembre à 14:00 ». */
export const momentOf = (d = new Date()) => `${localDate(d)}T${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
export function describeMoment(at:string, now = new Date()) {
  const date=new Date(`${at.slice(0,10)}T12:00:00`), distance=Math.round((date.getTime()-new Date(`${localDate(now)}T12:00:00`).getTime())/86_400_000);
  return `${distance===0?'aujourd’hui':distance===1?'demain':distance===-1?'hier':date.toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long',...(date.getFullYear()!==now.getFullYear()?{year:'numeric' as const}:{})})} à ${at.slice(11,16)}`;
}
export const readableDate = (date: string, long=false) => date ? new Date(date+'T12:00:00').toLocaleDateString('fr-FR',{day:'numeric',month:long?'long':'short'}) : 'Sans date';
export const colors = ['#013AFB','#00ff97','#ff5a3a','#ff1ef7','#a995ff','#ffcc66'];
export const providerInfo = {
  openai:{name:'OpenAI',endpoint:'https://api.openai.com/v1',color:'#00ff97',brand:'openai',web:'https://chatgpt.com/'},
  anthropic:{name:'Claude',endpoint:'https://api.anthropic.com/v1',color:'#e8aa87',brand:'claude',web:'https://claude.ai/'},
  gemini:{name:'Gemini',endpoint:'https://generativelanguage.googleapis.com/v1beta/openai',color:'#a995ff',brand:'gemini',web:'https://gemini.google.com/'},
  ollama:{name:'Ollama',endpoint:'http://localhost:11434/v1',color:'#f2f4f8',brand:'ollama',web:'https://ollama.com/'},
  compatible:{name:'Compatible',endpoint:'http://localhost:1234/v1',color:'#ffcc66',brand:'',web:'https://lmstudio.ai/'},
  local:{name:'Local',endpoint:'http://127.0.0.1',color:'#7bd88f',brand:'',web:'https://huggingface.co/prism-ml/Ternary-Bonsai-2-9B-gguf'},
} as const;
export function initialWorkspace(): Workspace {
  return {version:1,board:structuredClone(defaultBoard),activity:{enabled:false,day:"",apps:[],history:[]},academics:{semester:"Semestre 1",officialGpa:null,modules:[]},profile:{name:'',handle:'étudiant',email:'',bio:'Build. Learn. Repeat.',campus:'Lille',course:'Epitech',startDate:'2027-02-01',github:'',website:'',skills:['Curiosité','Code','Créativité'],avatar:'',cover:'blue',banner:{...defaultProfileBanner}},settings:{theme:'dark',reduceMotion:false,focusMinutes:25,breakMinutes:5,weeklyGoal:300,accent:'#013AFB',radius:'normal',greeting:'',banner:{...defaultBanner},dashboard:{...defaultDashboard},longBreakMinutes:15,longBreakEvery:4,autoBreak:false,focusSound:true,agendaView:'week',agendaWeekends:true,agendaStartHour:8,font:'poppins',notesFont:'same',notesSize:'normal',notesWidth:'normal',spellcheck:true,density:'normal',startPage:'dashboard',linksView:'grid',ticketCard:{project:true,labels:true,description:false,priority:true,counts:true},trackAlways:false,notifications:true},projects:[],tickets:[],notes:[],events:[],conversations:[],sessions:[],agents:[],reminders:[],checklists:[],resources:[
    {id:uid(),name:'Intranet Epitech',url:'https://intra.epitech.eu/',category:'campus',color:'',icon:'auto',note:'',pinned:false},
    {id:uid(),name:'Campus de Lille',url:'https://www.epitech.eu/ecole-informatique-lille/',category:'campus',color:'',icon:'auto',note:'',pinned:false},
    {id:uid(),name:'GitHub',url:'https://github.com/',category:'dev',color:'',icon:'auto',note:'',pinned:false},
    {id:uid(),name:'MDN',url:'https://developer.mozilla.org/fr/',category:'dev',color:'',icon:'auto',note:'',pinned:false},
    {id:uid(),name:'theSVG',url:'https://thesvg.org/',category:'dev',color:'',icon:'auto',note:'',pinned:false},
    {id:uid(),name:'Codex',url:'https://chatgpt.com/codex',category:'ai',color:'',icon:'auto',note:'',pinned:false},
    {id:uid(),name:'ChatGPT',url:'https://chatgpt.com/',category:'ai',color:'',icon:'auto',note:'',pinned:false},
    {id:uid(),name:'Claude',url:'https://claude.ai/',category:'ai',color:'',icon:'auto',note:'',pinned:false},
  ]};
}
export function ticketDone(ticket:Pick<Ticket,'status'>,workspace:Pick<Workspace,'board'>){return workspace.board.columns.some(c=>c.id===ticket.status&&c.done);}
export function ticketStatusLabel(status:string,workspace:Pick<Workspace,'board'>){return workspace.board.columns.find(c=>c.id===status)?.name||status;}
export function ticketPriorityLabel(priority:string,workspace:Pick<Workspace,'board'>){return workspace.board.priorities.find(p=>p.id===priority)?.name||priority;}
export function projectProgress(projectId:string, tickets:Ticket[],workspace:Pick<Workspace,'board'>={board:defaultBoard}) { const items=tickets.filter(t=>t.projectId===projectId); return items.length ? Math.round(items.filter(t=>ticketDone(t,workspace)).length/items.length*100) : 0; }
export function weekFocus(sessions:Workspace['sessions'], date = new Date()) {
  const monday = new Date(date); monday.setHours(0,0,0,0); monday.setDate(monday.getDate()-((monday.getDay()+6)%7));
  const end = new Date(monday); end.setDate(end.getDate()+7);
  // Session stamps are ISO strings in UTC: comparing them as text skips every session outside the week.
  const from = monday.toISOString(), to = end.toISOString(), totals = new Map<string,number>();
  for (const session of sessions) { if (session.at < from || session.at >= to) continue; const key = localDate(new Date(session.at)); totals.set(key,(totals.get(key)||0)+session.minutes); }
  return Array.from({length:7},(_,i)=>{const day=new Date(monday);day.setDate(day.getDate()+i);const key=localDate(day);return {label:['L','M','M','J','V','S','D'][i],date:key,minutes:totals.get(key)||0};});
}
export function addStarterKit(data: Workspace): Workspace {
  const seeds: [string,Project['icon'],string,string[]][]=[['Les bases du C','terminal','#013AFB',['C','Fondamentaux']],['Mon portfolio','globe','#00ff97',['Web','Personnel']],['Mon environnement Linux','cpu','#ff5a3a',['Linux','Outils']]];
  const projects=seeds.filter(([name])=>!data.projects.some(p=>p.name===name)).map(([name,icon,color,tags])=>({id:uid(),name,icon,iconMode: 'auto' as const,color,tags,description:'',status:'idea' as const,due:'',repo:'',folder:'',createdAt:now()}));
  return {...data,projects:[...data.projects,...projects],tickets:[...data.tickets,...projects.flatMap(p=>["Définir mon objectif","Faire une première version"].map(title=>ticketSchema.parse({id:uid(),title,description:'',projectId:p.id,status:data.board.columns.find(c=>!c.done)?.id||data.board.columns[0].id,priority:data.board.priorities.find(p=>p.id==='medium')?.id||data.board.priorities[0].id,due:'',createdAt:now()})))]};
}
