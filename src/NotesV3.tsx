import { Fragment,useEffect,useMemo,useRef,useState } from 'react';
import type { CSSProperties,KeyboardEvent as ReactKeyboardEvent,MouseEvent as ReactMouseEvent,ReactNode } from 'react';
import { Copy,Bold,Italic,Underline,Strikethrough,Highlighter,Baseline,ChevronDown,Ban,RemoveFormatting,Heading1,Heading2,Pilcrow,List,ListOrdered,ListChecks,Quote,Code2,SeparatorHorizontal,ImagePlus,Undo2,Redo2,Search,Plus,Pin,Trash2,FileText,Check,Download,Tag,X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useStore,useStatus } from './store';
import { now,uid } from './model';
import type { Note } from './model';
import { Button,IconButton,Confirm,Select,useContextMenu } from './ui';
import { cleanNoteHtml,hydrateNoteHtml,inlineNoteImages,noteImage,noteMarkdown,noteText,plainNoteHtml,NOTE_LIMIT,HIGHLIGHT,HIGHLIGHT_COLORS,TEXT_COLORS,sameColor,usedFonts } from './rich-note';
import type { Swatch } from './rich-note';
import { mediaEnabled,mediaUrl,readMedia,storeMedia } from './media';
import { fontChoices,fontFamily,loadFont } from './fonts';
import { errorText,exportText,openLink } from './bridge';
import './notes-v3.css';
import {ColorPicker} from './ColorPicker';
import {useSidebarResize} from './SidebarResize';

export function NotesV3({open}:{open?:string}){
  const {data,update,toast}=useStore(),[selected,setSelected]=useState(open&&data.notes.some(n=>n.id===open)?open:data.notes[0]?.id||''),[query,setQuery]=useState(''),[removing,setRemoving]=useState<Note|null>(null);
  const [tag,setTag]=useState('');
  const sidebar=useSidebarResize('epidesk.notes-sidebar',260);
  // A preview is computed once per version of a note: typing in one note never re-reads the others.
  const summaries=useMemo(()=>data.notes.map(note=>({note,preview:previewOf(note)})),[data.notes]);
  const tags=useMemo(()=>[...new Set(data.notes.flatMap(note=>note.tags))].sort((a,b)=>a.localeCompare(b,'fr')),[data.notes]);
  useEffect(()=>{if(tag&&!tags.includes(tag))setTag('');},[tag,tags]);
  const notes=useMemo(()=>{const needle=query.toLocaleLowerCase('fr');return summaries.filter(({note,preview})=>(!tag||note.tags.includes(tag))&&(!needle||`${note.title} ${note.tags.join(' ')} ${preview}`.toLocaleLowerCase('fr').includes(needle))).sort((a,b)=>Number(b.note.pinned)-Number(a.note.pinned)||b.note.updatedAt.localeCompare(a.note.updatedAt));},[summaries,query,tag]);
  const current=data.notes.find(n=>n.id===selected)||data.notes[0];
  const {open:openMenu,menu}=useContextMenu();
  const duplicate=(note:Note)=>{const copy:Note={...note,id:uid(),title:`${note.title} (copie)`.slice(0,160),pinned:false,updatedAt:now()};update(d=>({...d,notes:[copy,...d.notes]}));setSelected(copy.id);};
  const noteMenu=(note:Note,event:Parameters<typeof openMenu>[0])=>openMenu(event,[{label:'Ouvrir',icon:<FileText size={14}/>,onSelect:()=>setSelected(note.id)},{label:note.pinned?'Désépingler':'Épingler',icon:<Pin size={14}/>,onSelect:()=>update(d=>({...d,notes:d.notes.map(n=>n.id===note.id?{...n,pinned:!n.pinned}:n)}))},{label:'Dupliquer',icon:<Copy size={14}/>,onSelect:()=>duplicate(note)},'separator',{label:'Supprimer…',icon:<Trash2 size={14}/>,danger:true,hint:'Suppr',onSelect:()=>setRemoving(note)}]);
  useEffect(()=>{if(open&&data.notes.some(n=>n.id===open)){setSelected(open);setQuery('');}},[open]);
  const add=()=>{const entry:Note={id:uid(),title:'Nouvelle note',body:'',format:'html',pinned:false,updatedAt:now(),tags:[]};update(d=>({...d,notes:[entry,...d.notes]}));setSelected(entry.id);setQuery('');};
  // Full page, edge to edge like Agents: the page title and the "new note" action live at the top of the list.
  return <div className="notes-v3"><div className="notes-v3-layout" ref={sidebar.container} style={sidebar.style}>
    <aside className="notes-v3-sidebar" aria-label="Notes"><div className="notes-v3-side-head"><h1>Notes</h1><button type="button" className="notes-v3-new" onClick={add}><Plus size={15}/>Nouvelle note</button></div><div className="notes-v3-search"><Search size={16}/><input aria-label="Rechercher dans les notes" placeholder="Rechercher" value={query} onChange={e=>setQuery(e.target.value)}/></div>{!!tags.length&&<div className="notes-v3-tags" role="group" aria-label="Filtrer par étiquette"><button type="button" aria-pressed={!tag} className={!tag?'active':''} onClick={()=>setTag('')}>Toutes</button>{tags.map(value=><button type="button" key={value} aria-pressed={tag===value} className={tag===value?'active':''} onClick={()=>setTag(tag===value?'':value)}>{value}</button>)}</div>}<div className="notes-v3-count">{notes.length} note{notes.length>1?'s':''}</div><div className="notes-v3-list">{notes.map(({note,preview})=><button key={note.id} className={`note-v3-card ${current?.id===note.id?'selected':''}`} onClick={()=>setSelected(note.id)} onContextMenu={event=>noteMenu(note,event)} onKeyDown={event=>{if(event.key==='Delete'){event.preventDefault();setRemoving(note);}}}><div><FileText size={15}/><time>{new Date(note.updatedAt).toLocaleDateString('fr-FR',{day:'numeric',month:'short'})}</time>{note.pinned&&<Pin size={12}/>}</div><strong>{note.title}</strong><p>{preview.trim().slice(0,110)||'Note vide'}</p>{!!note.tags.length&&<span className="note-v3-card-tags">{note.tags.slice(0,3).map(value=><i key={value}>{value}</i>)}</span>}</button>)}{!notes.length&&<p className="notes-v3-empty">{query?'Aucun résultat':'Aucune note'}</p>}</div></aside>
    <div {...sidebar.handle} aria-label="Largeur de la liste des notes"/>
    {current?<RichEditor key={current.id} note={current} onRemove={()=>setRemoving(current)}/>:<div className="notes-v3-blank"><FileText size={32}/><Button onClick={add}><Plus size={15}/>Écrire une note</Button></div>}
    </div>{removing&&<Confirm title="Supprimer cette note ?" onClose={()=>setRemoving(null)} onConfirm={()=>{const note=removing,at=data.notes.findIndex(n=>n.id===note.id);update(d=>({...d,notes:d.notes.filter(n=>n.id!==note.id)}));if(selected===note.id)setSelected('');setRemoving(null);toast('Note supprimée',false,{label:'Annuler',run:()=>{update(d=>{if(d.notes.some(n=>n.id===note.id)||d.notes.length>=3000)return d;const next=[...d.notes];next.splice(Math.max(0,Math.min(at,next.length)),0,note);return{...d,notes:next};});setSelected(note.id);}});}}>« {removing.title} »</Confirm>}{menu}</div>;
}

const previews=new WeakMap<Note,string>();
function previewOf(note:Note){let value=previews.get(note);if(value===undefined){value=noteText(note.body,note.format);previews.set(note,value);}return value;}

type Tool={label:string;key:string;icon:LucideIcon;size?:number;run:()=>void};
const INLINE_STATES=['bold','italic','underline','strikeThrough','insertUnorderedList','insertOrderedList'];
const SHORTCUTS:Record<string,string>={'-':'list','*':'list','1.':'ordered','#':'h1','##':'h2','>':'quote','[]':'checklist','[ ]':'checklist','```':'pre'};
const isHighlight=(el:Element)=>el.tagName==='MARK'||(el instanceof HTMLElement&&!!el.style.backgroundColor&&el.style.backgroundColor!=='transparent');
function unwrap(el:Element){el.replaceWith(...Array.from(el.childNodes));}
// The quick "Surligner" button reuses the last highlight picked in the palette, for the whole session.
let lastHighlight=HIGHLIGHT_COLORS[0].value;

/** Palette of the toolbar: opens under its button, keeps the editor's selection (nothing here takes the focus on a click). */
function SwatchMenu({label,swatches,current,none,icon,highlight=false,onPick}:{label:string;swatches:Swatch[];current:string;none:string;icon:ReactNode;highlight?:boolean;onPick:(value:string)=>void}){
  const [open,setOpen]=useState(false),box=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),keyboard=useRef(false);
  const [opacity,setOpacity]=useState(42);
  const selected=swatches.find(swatch=>sameColor(swatch.value,current));
  useEffect(()=>{if(!open)return;const outside=(e:PointerEvent)=>{if(!box.current?.contains(e.target as Node))setOpen(false);},escape=(e:KeyboardEvent)=>{if(e.key==='Escape')setOpen(false);};
    document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape);if(keyboard.current)box.current?.querySelector<HTMLButtonElement>('.notes-swatch-grid [aria-pressed=true],.notes-swatch-grid button')?.focus();
    return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape);};},[open]);
  const pick=(value:string)=>{setOpen(false);onPick(value);};
  const move=(e:ReactKeyboardEvent<HTMLDivElement>)=>{if((e.target as Element).closest('.notes-custom-color'))return;if(e.key==='Escape'){e.preventDefault();e.stopPropagation();setOpen(false);trigger.current?.focus();return;}const step=({ArrowRight:1,ArrowLeft:-1,ArrowDown:5,ArrowUp:-5} as Record<string,number>)[e.key];if(!step)return;
    const items=Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button')),at=items.indexOf(document.activeElement as HTMLButtonElement);if(at<0)return;e.preventDefault();items[Math.max(0,Math.min(items.length-1,at+step))].focus();};
  return <div className={`notes-swatch ${highlight?'is-highlight':''}`} ref={box}><button ref={trigger} type="button" className={`icon-button notes-swatch-trigger ${open?'selected':''}`} aria-label={label} title={label} aria-haspopup="dialog" aria-expanded={open} onMouseDown={e=>e.preventDefault()} onClick={e=>{keyboard.current=e.detail===0;setOpen(!open);}}>{icon}</button>
    {open&&<div className="notes-swatch-pop" role="dialog" aria-label={label} onKeyDown={move} onMouseDown={e=>{if(!(e.target as Element).closest('.notes-custom-color'))e.preventDefault();}}><span className="notes-swatch-title">{label}</span><div className="notes-swatch-grid">{swatches.map(swatch=><button type="button" key={swatch.value} aria-label={swatch.name} title={swatch.name} aria-pressed={selected===swatch} style={{'--swatch':swatch.value} as CSSProperties} onClick={()=>pick(swatch.value)}>A</button>)}</div><div className="notes-custom-color"><ColorPicker label={highlight?'Surlignage personnalisé':'Texte personnalisé'} value={/^#[0-9a-f]{6}$/i.test(current)?current:''} onChange={value=>{if(highlight){const channels=[1,3,5].map(index=>parseInt(value.slice(index,index+2),16));pick(`rgba(${channels.join(', ')}, ${opacity/100})`);}else pick(value);}}/>{highlight&&<label>Intensité <input aria-label="Intensité du surlignage" type="range" min="10" max="100" step="1" value={opacity} onChange={event=>setOpacity(Number(event.target.value))}/><output>{opacity}%</output></label>}</div><button type="button" className="notes-swatch-none" aria-pressed={!selected&&!current} onClick={()=>pick('')}><Ban size={14}/>{none}</button></div>}</div>;
}
// DOM rewrites detach the nodes a selection points to: keep it as text offsets and put it back afterwards.
function textOffsets(root:Node){const selection=window.getSelection();if(!selection?.rangeCount)return null;const current=selection.getRangeAt(0);if(!root.contains(current.startContainer))return null;const before=document.createRange();before.selectNodeContents(root);before.setEnd(current.startContainer,current.startOffset);const start=before.toString().length;return {start,end:start+current.toString().length};}
function restoreOffsets(root:Node,offsets:{start:number;end:number}|null){if(!offsets)return;const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),range=document.createRange();range.setStart(root,0);range.collapse(true);let position=0,started=false,node=walker.nextNode() as Text|null;
  while(node){const next=position+node.length;if(!started&&offsets.start<=next){range.setStart(node,offsets.start-position);started=true;}if(started&&offsets.end<=next){range.setEnd(node,offsets.end-position);break;}position=next;node=walker.nextNode() as Text|null;}
  const selection=window.getSelection();selection?.removeAllRanges();selection?.addRange(range);}

// Checkbox controls belong to the editor only: cleanNoteHtml discards buttons before saving/exporting.
function syncCheckboxes(root:HTMLElement){
  root.querySelectorAll<HTMLButtonElement>('button.note-check').forEach(button=>{if(!button.parentElement?.matches('ul[data-checklist]>li'))button.remove();});
  root.querySelectorAll<HTMLLIElement>('ul[data-checklist]>li').forEach(item=>{
    const buttons=Array.from(item.children).filter(child=>child.matches('button.note-check')) as HTMLButtonElement[];
    let button=buttons.shift();buttons.forEach(extra=>extra.remove());
    if(!button){button=document.createElement('button');button.type='button';button.className='note-check';button.contentEditable='false';button.setAttribute('role','checkbox');item.prepend(button);}
    button.setAttribute('aria-checked',String(item.getAttribute('data-checked')==='true'));
    button.setAttribute('aria-label',`Tâche : ${(item.textContent||'Sans titre').trim().slice(0,160)}`);
  });
}

function RichEditor({note,onRemove}:{note:Note;onRemove:()=>void}){
  const {data,update,toast,flush}=useStore(),{saving}=useStatus(),{open:openMenu,menu}=useContextMenu(),editor=useRef<HTMLDivElement>(null),dom=useRef<HTMLDivElement|null>(null),otherNotes=useRef(0),[tagText,setTagText]=useState(''),upload=useRef<HTMLInputElement>(null),range=useRef<Range|null>(null),pending=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),alive=useRef(true);
  const [title,setTitle]=useState(note.title),[count,setCount]=useState(noteText(note.body,note.format).trim().split(/\s+/).filter(Boolean).length),[uploading,setUploading]=useState(false),[active,setActive]=useState<string[]>([]),[font,setFont]=useState(''),[size,setSize]=useState('3'),[editing,setEditing]=useState(false),[ink,setInk]=useState(''),[paint,setPaint]=useState(''),[quick,setQuick]=useState(lastHighlight);
  const latestHtml=useRef(note.format==='html'?cleanNoteHtml(note.body):plainNoteHtml(note.body)),dirty=useRef(false);
  const patch=(value:Partial<Note>)=>update(d=>({...d,notes:d.notes.map(n=>n.id===note.id?{...n,...value,updatedAt:now()}:n)}));
  otherNotes.current=data.notes.reduce((sum,n)=>sum+(n.id===note.id?0:n.body.length),0);
  // Typing only marks the note as changed. The editor is read and cleaned once, when the pause, a blur, a save or the unmount commits it:
  // `dom` keeps the node because React clears `editor` before the unmount cleanup runs.
  const capture=()=>{const node=dom.current;if(!node)return true;const html=cleanNoteHtml(node.innerHTML);if(html.length>NOTE_LIMIT||otherNotes.current+html.length>40_000_000){toast(html.length>NOTE_LIMIT?'Cette note atteint la limite de 8 Mo.':'Les notes atteignent la limite de 40 Mo.',true);node.innerHTML=hydrateNoteHtml(latestHtml.current);return false;}latestHtml.current=html;return true;};
  // Desktop: images pasted with other content arrive inline; move them to files and point the live elements at them.
  const externalize=()=>{const node=dom.current;if(!node||!mediaEnabled())return;for(const img of Array.from(node.querySelectorAll<HTMLImageElement>('img[src^="data:image/"]')))void storeMedia(img.getAttribute('src')||'').then(name=>{const url=mediaUrl(name);if(!url||!img.isConnected)return;img.setAttribute('data-media',name);img.src=url;dirty.current=true;clearTimeout(pending.current);pending.current=setTimeout(persist,600);}).catch(()=>{/* stays inline */});};
  const persist=()=>{clearTimeout(pending.current);if(dirty.current){dirty.current=false;if(capture()){patch({body:latestHtml.current,format:'html'});if(latestHtml.current.includes('data:image/'))externalize();}}void flush().then(()=>{if(alive.current&&!dirty.current)setEditing(false);}).catch(e=>{if(alive.current)toast(errorText(e),true);});};
  const save=()=>{if(!editor.current)return;const anchor=window.getSelection()?.anchorNode;if(anchor?.nodeType===Node.TEXT_NODE&&anchor.parentNode===editor.current)exec('formatBlock','p');syncCheckboxes(editor.current);dirty.current=true;setEditing(true);setCount((editor.current.textContent||'').trim().split(/\s+/).filter(Boolean).length);clearTimeout(pending.current);pending.current=setTimeout(persist,600);};
  useEffect(()=>{alive.current=true;dom.current=editor.current;try{document.execCommand('defaultParagraphSeparator',false,'p');}catch{/* facultatif */}usedFonts(latestHtml.current).forEach(id=>void loadFont(id));if(editor.current){editor.current.innerHTML=hydrateNoteHtml(latestHtml.current);syncCheckboxes(editor.current);}const flushEditor=()=>persist();window.addEventListener('epidesk:flush-editors',flushEditor);return()=>{window.removeEventListener('epidesk:flush-editors',flushEditor);alive.current=false;persist();};},[]);

  // Selection helpers: every lookup stays inside the editor.
  const nodeAtCaret=()=>{const root=editor.current,selection=window.getSelection();if(!root||!selection?.rangeCount)return null;const node=selection.getRangeAt(0).startContainer;if(!root.contains(node))return null;return node instanceof Element?node:node.parentElement;};
  const within=(selector:string)=>{const root=editor.current,found=nodeAtCaret()?.closest(selector);return found&&root&&root!==found&&root.contains(found)?found:null;};
  const remember=()=>{const selection=window.getSelection();if(!selection?.rangeCount||!editor.current?.contains(selection.anchorNode))return;range.current=selection.getRangeAt(0).cloneRange();
    const states=INLINE_STATES.filter(c=>{try{return document.queryCommandState(c);}catch{return false;}});
    const block=within('h1,h2,pre');if(block)states.push(block.tagName.toLowerCase());if(within('blockquote'))states.push('quote');
    if(within('ul[data-checklist]')){states.push('checklist');const list=states.indexOf('insertUnorderedList');if(list>=0)states.splice(list,1);}
    const node=nodeAtCaret();let cursor:Element|null=node;while(cursor&&cursor!==editor.current){if(isHighlight(cursor)){states.push('highlight');break;}cursor=cursor.parentElement;}
    setActive(states);
    // Colour and highlight at the caret: the closest element that sets them ("inherit" and "transparent" defer to the parent).
    let color='',background='';for(let at:Element|null=node;at&&at!==editor.current;at=at.parentElement){if(!(at instanceof HTMLElement))continue;
      const own=at.style.color||(at.tagName==='FONT'?at.getAttribute('color')||'':''),fill=at.tagName==='MARK'?at.style.backgroundColor||HIGHLIGHT:at.style.backgroundColor;
      if(!color&&own&&own!=='inherit')color=own;if(!background&&fill&&fill!=='transparent')background=fill;}
    setInk(color);setPaint(background);
    const face=(()=>{try{return document.queryCommandValue('fontName');}catch{return '';}})().replace(/["']/g,'').toLowerCase();setFont(fontChoices.find(item=>item.family.replace(/["']/g,'').split(',')[0].trim().toLowerCase()===face.split(',')[0].trim())?.id||'');
    const size=(()=>{try{return document.queryCommandValue('fontSize');}catch{return '';}})();setSize(['1','2','4','5','6','7'].includes(size)?size:'3');};
  useEffect(()=>{document.addEventListener('selectionchange',remember);return()=>document.removeEventListener('selectionchange',remember);},[]);
  const restore=()=>{if(document.activeElement===editor.current)return;editor.current?.focus();if(range.current&&editor.current?.contains(range.current.commonAncestorContainer)){const selection=window.getSelection();selection?.removeAllRanges();selection?.addRange(range.current);}};
  const exec=(name:string,value?:string)=>{document.execCommand('styleWithCSS',false,'false');document.execCommand(name,false,value);};
  // Chrome sometimes nests a new list inside the paragraph it came from: lift it out.
  const done=()=>{const root=editor.current,lists=root?Array.from(root.querySelectorAll('p>ul,p>ol')):[];
    if(lists.length){const selection=window.getSelection(),saved=selection?.rangeCount?selection.getRangeAt(0).cloneRange():null,bounds=saved&&[saved.startContainer,saved.startOffset,saved.endContainer,saved.endOffset] as const;
      lists.forEach(list=>{const p=list.parentElement!;const tail=document.createElement('p');while(list.nextSibling)tail.appendChild(list.nextSibling);p.after(list);if(tail.childNodes.length)list.after(tail);if(!p.childNodes.length||p.innerHTML==='<br>')p.remove();});
      if(bounds&&root!.contains(bounds[0])&&root!.contains(bounds[2])){const range=document.createRange();range.setStart(bounds[0],bounds[1]);range.setEnd(bounds[2],bounds[3]);selection!.removeAllRanges();selection!.addRange(range);}}
    remember();save();};
  const command=(name:string,value?:string)=>{restore();exec(name,value);done();};
  const toggleBlock=(tag:'h1'|'h2'|'pre')=>{restore();exec('formatBlock',within(tag)?'p':tag);done();};
  const toggleQuote=()=>{restore();const quote=within('blockquote');if(quote){const offsets=textOffsets(editor.current!),parts=Array.from(quote.childNodes);if(parts.every(n=>n.nodeType===Node.TEXT_NODE||n instanceof HTMLElement&&getComputedStyle(n).display==='inline')){const p=document.createElement('p');p.append(...parts);quote.replaceWith(p);}else unwrap(quote);restoreOffsets(editor.current!,offsets);}else exec('formatBlock','blockquote');done();};
  // Colours go through execCommand, so the browser splits the styled runs at the selection and undo works.
  // Removing one applies "inherit"/"transparent", which the sanitizer drops: the run just loses its style.
  const paintText=(value:string)=>{restore();document.execCommand('styleWithCSS',false,'true');document.execCommand('foreColor',false,value||'inherit');document.execCommand('styleWithCSS',false,'false');done();};
  // The browser cannot split a <mark> (the first yellow): the ones the selection touches become spans of the same yellow first.
  const unmark=()=>{const root=editor.current,selection=window.getSelection();if(!root||!selection?.rangeCount)return;const current=selection.getRangeAt(0),marks=Array.from(root.querySelectorAll('mark')).filter(el=>current.intersectsNode(el));if(!marks.length)return;
    const offsets=textOffsets(root);marks.forEach(mark=>{const span=document.createElement('span');span.style.backgroundColor=mark.style.backgroundColor||HIGHLIGHT;if(mark.style.color)span.style.color=mark.style.color;span.append(...Array.from(mark.childNodes));mark.replaceWith(span);});restoreOffsets(root,offsets);};
  const paintHighlight=(value:string)=>{restore();unmark();if(value){lastHighlight=value;setQuick(value);}exec('hiliteColor',value||'transparent');done();};
  const toggleHighlight=()=>{restore();const root=editor.current,selection=window.getSelection();if(!root||!selection?.rangeCount)return;const current=selection.getRangeAt(0);
    const found=Array.from(root.querySelectorAll('mark,[style]')).filter(el=>isHighlight(el)&&(current.intersectsNode(el)||el.contains(current.startContainer)));
    // A caret inside a highlight removes that whole highlight, as before.
    if(found.length&&selection.isCollapsed){const whole=document.createRange();whole.selectNodeContents(found[found.length-1]);selection.removeAllRanges();selection.addRange(whole);}
    paintHighlight(found.length?'':lastHighlight);};
  const clearFormat=()=>{restore();unmark();exec('removeFormat');done();};
  const toggleChecklist=()=>{restore();const list=within('ul[data-checklist]');if(list){list.removeAttribute('data-checklist');exec('insertUnorderedList');}else{if(!within('ul'))exec('insertUnorderedList');within('ul')?.setAttribute('data-checklist','');}done();};
  const insertImage=async(file:File)=>{if(uploading)return;remember();setUploading(true);try{const src=await noteImage(file);if(!alive.current)return;
    // Desktop: the image becomes a file and the note only keeps its name. Web preview: small inline image, within the size limits.
    if(mediaEnabled()){const name=await storeMedia(src);if(!alive.current)return;command('insertHTML',`<img data-media="${name}" src="${mediaUrl(name)}" alt="Image"><p><br></p>`);return;}
    const size=(dom.current?.innerHTML.length??latestHtml.current.length)+src.length;if(size>NOTE_LIMIT)throw new Error('Cette image dépasse la limite de 8 Mo par note.');if(otherNotes.current+size>40_000_000)throw new Error('Les notes atteignent la limite de 40 Mo.');command('insertHTML',`<img src="${src}" alt="Image"><p><br></p>`);}catch(e){if(alive.current)toast(errorText(e),true);}finally{if(alive.current)setUploading(false);}};
  const addTag=()=>{const value=tagText.trim().replace(/^#+/,'').slice(0,30);if(value&&!note.tags.includes(value)&&note.tags.length<12)patch({tags:[...note.tags,value]});setTagText('');};
  // Exports read the committed note; stored images are put back inline so the file stands alone.
  const exportAs=(kind:'md'|'html')=>{persist();void (async()=>{const html=await inlineNoteImages(latestHtml.current,readMedia),name=title.trim()||'Note';const content=kind==='md'?`# ${name}\n\n${noteMarkdown(html)}`:`<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${name.replace(/[<>&]/g,'')}</title><style>body{font:16px/1.7 system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 20px;color:#16181d}img{max-width:100%}pre{background:#f3f4f7;padding:12px;border-radius:8px;overflow:auto}blockquote{border-left:3px solid #ccd;margin-left:0;padding-left:14px;color:#555}mark{background:#ffe08a}li[data-checked=true]{text-decoration:line-through;color:#777}</style></head><body><h1>${name.replace(/[<>&]/g,'')}</h1>${html}</body></html>`;if(await exportText(name,kind,content))toast('Note exportée');})().catch(e=>toast(errorText(e),true));};
  const print=()=>{persist();document.body.classList.add('printing-note');const done=()=>{document.body.classList.remove('printing-note');window.removeEventListener('afterprint',done);};window.addEventListener('afterprint',done);window.print();setTimeout(done,60_000);};

  // Markdown-like shortcuts at the start of a line: "# ", "- ", "1. ", "[] ", "> ", "``` ".
  const shortcut=(e:ReactKeyboardEvent<HTMLDivElement>)=>{const root=editor.current,selection=window.getSelection();if(!root||!selection?.isCollapsed||!selection.anchorNode)return false;
    const block=nodeAtCaret()?.closest('p,div,li,h1,h2')||root;if(!root.contains(block))return false;const before=document.createRange();before.setStart(block,0);before.setEnd(selection.anchorNode,selection.anchorOffset);const action=SHORTCUTS[before.toString()];if(!action)return false;
    e.preventDefault();selection.removeAllRanges();selection.addRange(before);exec('delete');
    if(action==='list')exec('insertUnorderedList');else if(action==='ordered')exec('insertOrderedList');else if(action==='quote')exec('formatBlock','blockquote');else if(action==='checklist'){if(!within('ul'))exec('insertUnorderedList');within('ul')?.setAttribute('data-checklist','');}else exec('formatBlock',action);
    done();return true;};
  const toggleTask=(item:Element)=>{item.toggleAttribute('data-checked');if(item.hasAttribute('data-checked'))item.setAttribute('data-checked','true');save();};
  const keyDown=(e:ReactKeyboardEvent<HTMLDivElement>)=>{
    if((e.target as Element).matches('button.note-check')){if(e.key===' '||e.key==='Enter'){e.preventDefault();toggleTask((e.target as Element).parentElement!);}return;}
    if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){const item=within('ul[data-checklist]>li');if(item){e.preventDefault();toggleTask(item);return;}}

    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();persist();return;}
    if(e.key===' '&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&shortcut(e))return;
    if(e.key==='Tab'){if(within('li')){e.preventDefault();exec(e.shiftKey?'outdent':'indent');done();}else if(within('pre')&&!e.shiftKey){e.preventDefault();exec('insertText','  ');}return;}
  };
  const click=(e:ReactMouseEvent<HTMLDivElement>)=>{const target=e.target as Element,link=target.closest('a');
    if(link&&(e.ctrlKey||e.metaKey)){e.preventDefault();void openLink(link.getAttribute('href')||'').catch(error=>toast(errorText(error),true));return;}
    const item=target.closest('li');if(item?.parentElement?.hasAttribute('data-checklist')&&(target.closest('button.note-check')||e.clientX-item.getBoundingClientRect().left<26)){e.preventDefault();toggleTask(item);}};

  const groups:Tool[][]=[
    [{label:'Gras',key:'bold',icon:Bold,run:()=>command('bold')},{label:'Italique',key:'italic',icon:Italic,run:()=>command('italic')},{label:'Souligner',key:'underline',icon:Underline,run:()=>command('underline')},{label:'Barrer',key:'strikeThrough',icon:Strikethrough,run:()=>command('strikeThrough')}],
    [{label:'Titre 1',key:'h1',icon:Heading1,size:18,run:()=>toggleBlock('h1')},{label:'Titre 2',key:'h2',icon:Heading2,size:18,run:()=>toggleBlock('h2')},{label:'Paragraphe',key:'p',icon:Pilcrow,run:()=>command('formatBlock','p')}],
    [{label:'Liste à puces',key:'insertUnorderedList',icon:List,size:17,run:()=>command('insertUnorderedList')},{label:'Liste numérotée',key:'insertOrderedList',icon:ListOrdered,size:17,run:()=>command('insertOrderedList')},{label:'Liste de tâches',key:'checklist',icon:ListChecks,size:17,run:toggleChecklist},{label:'Citation',key:'quote',icon:Quote,run:toggleQuote},{label:'Bloc de code',key:'pre',icon:Code2,size:17,run:()=>toggleBlock('pre')},{label:'Séparateur',key:'hr',icon:SeparatorHorizontal,size:17,run:()=>command('insertHTML','<hr><p><br></p>')}],
  ];
  // Text colour, highlight (one click with the last colour, or the palette) and clearing: right after bold/italic.
  const colors=<div className="notes-v3-tools notes-v3-colors"><SwatchMenu label="Couleur du texte" swatches={TEXT_COLORS} current={ink} none="Par défaut" onPick={paintText} icon={<Baseline size={17} className="notes-ink" style={{'--ink':ink||'currentColor'} as CSSProperties}/>}/>
    <div className="notes-split"><IconButton label="Surligner" className={`notes-quick-highlight ${active.includes('highlight')?'selected':''}`} aria-pressed={active.includes('highlight')} style={{'--swatch':quick} as CSSProperties} onMouseDown={e=>e.preventDefault()} onClick={toggleHighlight}><Highlighter size={16}/></IconButton><SwatchMenu label="Surlignage" swatches={HIGHLIGHT_COLORS} current={paint} none="Aucun" highlight onPick={paintHighlight} icon={<ChevronDown size={13}/>}/></div>
    <IconButton label="Effacer la mise en forme" onMouseDown={e=>e.preventDefault()} onClick={clearFormat}><RemoveFormatting size={16}/></IconButton></div>;
  return <section className="notes-v3-editor"><div className="notes-v3-editor-head"><span className={`note-v3-status ${saving||editing?'is-saving':''}`}><Check size={13}/>{saving||editing?'Enregistrement…':'Enregistré'}</span><div className="row"><IconButton label="Exporter la note" onClick={event=>openMenu(event,[{label:'Markdown (.md)',icon:<FileText size={14}/>,onSelect:()=>exportAs('md')},{label:'Page web (.html)',icon:<Download size={14}/>,hint:'images incluses',onSelect:()=>exportAs('html')},'separator',{label:'Imprimer ou PDF…',icon:<Download size={14}/>,onSelect:print}])}><Download size={16}/></IconButton><IconButton label={note.pinned?'Désépingler la note':'Épingler la note'} className={note.pinned?'selected':''} onClick={()=>{persist();patch({pinned:!note.pinned});}}><Pin size={16} fill={note.pinned?'currentColor':'none'}/></IconButton><IconButton label="Supprimer la note" onClick={()=>{persist();onRemove();}}><Trash2 size={16}/></IconButton></div></div>
    <div className="notes-v3-formatbar" role="toolbar" aria-label="Mise en forme"><div className="notes-v3-tools notes-v3-type"><Select className="notes-font-select" label="Police du texte sélectionné" value={font} placeholder="Police" options={[{value:'',label:'Police de la note'},...fontChoices.map(item=>({value:item.id,label:item.name.replace(' (par défaut)','')}))]} onChange={id=>{if(id){void loadFont(id).then(()=>undefined);command('fontName',fontFamily(id));setFont(id);}else command('fontName','inherit');}}/><Select className="notes-size-select" label="Taille du texte sélectionné" value={size} options={[{value:'2',label:'Petit'},{value:'3',label:'Normal'},{value:'4',label:'Moyen'},{value:'5',label:'Grand'},{value:'6',label:'Très grand'}]} onChange={value=>{command('fontSize',value);setSize(value);}}/></div>{groups.map((group,index)=><Fragment key={index}><div className="notes-v3-tools">{group.map(t=><IconButton key={t.key} label={t.label} className={active.includes(t.key)?'selected':''} aria-pressed={['p','hr'].includes(t.key)?undefined:active.includes(t.key)} onMouseDown={e=>e.preventDefault()} onClick={t.run}><t.icon size={t.size||16}/></IconButton>)}</div>{index===0&&colors}</Fragment>)}
    <div className="notes-v3-tools"><IconButton label="Ajouter une image" disabled={uploading} onMouseDown={e=>e.preventDefault()} onClick={()=>{remember();upload.current?.click();}}><ImagePlus size={17}/></IconButton><input hidden ref={upload} type="file" accept="image/png,image/jpeg,image/webp" aria-label="Image de la note" onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void insertImage(file);}}/></div><span className="spacer"/><div className="notes-v3-tools"><IconButton label="Annuler la modification" onMouseDown={e=>e.preventDefault()} onClick={()=>command('undo')}><Undo2 size={16}/></IconButton><IconButton label="Rétablir" onMouseDown={e=>e.preventDefault()} onClick={()=>command('redo')}><Redo2 size={16}/></IconButton></div></div>
    <div className="notes-v3-paper"><input className="notes-v3-title" aria-label="Titre de la note" maxLength={160} placeholder="Sans titre" value={title} onChange={e=>{setTitle(e.target.value);patch({title:e.target.value.trim()||'Sans titre'});}} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();editor.current?.focus();}}}/>
    <div className="notes-v3-taglist"><Tag size={13}/>{note.tags.map(value=><span key={value}>{value}<button type="button" aria-label={`Retirer l’étiquette ${value}`} onClick={()=>patch({tags:note.tags.filter(item=>item!==value)})}><X size={11}/></button></span>)}{note.tags.length<12&&<input aria-label="Ajouter une étiquette à la note" placeholder={note.tags.length?'Ajouter…':'Ajouter une étiquette'} maxLength={30} value={tagText} onChange={e=>setTagText(e.target.value)} onBlur={addTag} onKeyDown={e=>{if(e.key==='Enter'||e.key===','){e.preventDefault();addTag();}else if(e.key==='Backspace'&&!tagText&&note.tags.length)patch({tags:note.tags.slice(0,-1)});}}/>}</div>
    <div ref={editor} className="notes-v3-content" role="textbox" aria-label="Contenu de la note" aria-multiline="true" contentEditable suppressContentEditableWarning spellCheck={data.settings.spellcheck} data-placeholder="Écris ici… (# titre, - liste, [] tâche, > citation)" onInput={event=>{if((event.nativeEvent as InputEvent).inputType==='insertParagraph')within('ul[data-checklist]>li')?.removeAttribute('data-checked');save();}} onBlur={persist} onKeyDown={keyDown} onClick={click} onPaste={e=>{e.preventDefault();const image=[...e.clipboardData.files].find(f=>f.type.startsWith('image/'));if(image){void insertImage(image);return;}const html=e.clipboardData.getData('text/html');command('insertHTML',html?cleanNoteHtml(html):plainNoteHtml(e.clipboardData.getData('text/plain')));}} onDrop={e=>{const file=[...e.dataTransfer.files].find(f=>f.type.startsWith('image/'));if(file){e.preventDefault();void insertImage(file);}else if(e.dataTransfer.files.length)e.preventDefault();}}/></div><div className="notes-v3-bottom"><span>{uploading?'Optimisation de l’image…':'Ctrl+Entrée pour cocher une tâche · Tab pour indenter'}</span><span>{count} mot{count>1?'s':''} · {Math.max(1,Math.round(count/220))} min de lecture</span></div>{menu}
  </section>;
}
