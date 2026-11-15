import { useEffect,useMemo,useRef,useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent,MouseEvent as ReactMouseEvent } from 'react';
import { Copy,Bold,Italic,Underline,Strikethrough,Highlighter,Heading1,Heading2,Pilcrow,List,ListOrdered,ListChecks,Quote,Code2,SeparatorHorizontal,ImagePlus,Undo2,Redo2,Search,Plus,Pin,Trash2,FileText,Check } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useStore } from './store';
import { now,uid } from './model';
import type { Note } from './model';
import { Button,IconButton,Confirm,Select,useContextMenu } from './ui';
import { cleanNoteHtml,noteImage,noteText,plainNoteHtml,NOTE_LIMIT,HIGHLIGHT,usedFonts } from './rich-note';
import { fontChoices,fontFamily,loadFont } from './fonts';
import { errorText,openLink } from './bridge';
import './notes-v3.css';

export function NotesV3(){
  const {data,update}=useStore(),[selected,setSelected]=useState(data.notes[0]?.id||''),[query,setQuery]=useState(''),[removing,setRemoving]=useState<Note|null>(null);
  const summaries=useMemo(()=>data.notes.map(note=>({note,preview:noteText(note.body,note.format)})),[data.notes]);
  const notes=summaries.filter(({note,preview})=>`${note.title} ${preview}`.toLocaleLowerCase('fr').includes(query.toLocaleLowerCase('fr'))).sort((a,b)=>Number(b.note.pinned)-Number(a.note.pinned)||b.note.updatedAt.localeCompare(a.note.updatedAt));
  const current=data.notes.find(n=>n.id===selected)||data.notes[0];
  const {open:openMenu,menu}=useContextMenu();
  const duplicate=(note:Note)=>{const copy:Note={...note,id:uid(),title:`${note.title} (copie)`.slice(0,160),pinned:false,updatedAt:now()};update(d=>({...d,notes:[copy,...d.notes]}));setSelected(copy.id);};
  const noteMenu=(note:Note,event:Parameters<typeof openMenu>[0])=>openMenu(event,[{label:'Ouvrir',icon:<FileText size={14}/>,onSelect:()=>setSelected(note.id)},{label:note.pinned?'Désépingler':'Épingler',icon:<Pin size={14}/>,onSelect:()=>update(d=>({...d,notes:d.notes.map(n=>n.id===note.id?{...n,pinned:!n.pinned}:n)}))},{label:'Dupliquer',icon:<Copy size={14}/>,onSelect:()=>duplicate(note)},'separator',{label:'Supprimer…',icon:<Trash2 size={14}/>,danger:true,hint:'Suppr',onSelect:()=>setRemoving(note)}]);
  const add=()=>{const entry:Note={id:uid(),title:'Nouvelle note',body:'',format:'html',pinned:false,updatedAt:now()};update(d=>({...d,notes:[entry,...d.notes]}));setSelected(entry.id);setQuery('');};
  return <div className="notes-v3"><div className="page-head"><h1>Notes</h1><Button variant="primary" onClick={add}><Plus size={16}/>Nouvelle note</Button></div><div className="notes-v3-layout">
    <aside className="notes-v3-sidebar"><div className="notes-v3-search"><Search size={16}/><input aria-label="Rechercher dans les notes" placeholder="Rechercher" value={query} onChange={e=>setQuery(e.target.value)}/></div><div className="notes-v3-count">{notes.length} note{notes.length>1?'s':''}</div><div className="notes-v3-list">{notes.map(({note,preview})=><button key={note.id} className={`note-v3-card ${current?.id===note.id?'selected':''}`} onClick={()=>setSelected(note.id)} onContextMenu={event=>noteMenu(note,event)} onKeyDown={event=>{if(event.key==='Delete'){event.preventDefault();setRemoving(note);}}}><div><FileText size={15}/><time>{new Date(note.updatedAt).toLocaleDateString('fr-FR',{day:'numeric',month:'short'})}</time>{note.pinned&&<Pin size={12}/>}</div><strong>{note.title}</strong><p>{preview.trim().slice(0,110)||'Note vide'}</p></button>)}{!notes.length&&<p className="notes-v3-empty">{query?'Aucun résultat':'Aucune note'}</p>}</div></aside>
    {current?<RichEditor key={current.id} note={current} onRemove={()=>setRemoving(current)}/>:<div className="notes-v3-blank"><FileText size={32}/><Button onClick={add}><Plus size={15}/>Écrire une note</Button></div>}
    </div>{removing&&<Confirm title="Supprimer cette note ?" onClose={()=>setRemoving(null)} onConfirm={()=>{update(d=>({...d,notes:d.notes.filter(n=>n.id!==removing.id)}));if(selected===removing.id)setSelected('');setRemoving(null);}}>« {removing.title} »</Confirm>}{menu}</div>;
}

type Tool={label:string;key:string;icon:LucideIcon;size?:number;run:()=>void};
const INLINE_STATES=['bold','italic','underline','strikeThrough','insertUnorderedList','insertOrderedList'];
const SHORTCUTS:Record<string,string>={'-':'list','*':'list','1.':'ordered','#':'h1','##':'h2','>':'quote','[]':'checklist','[ ]':'checklist','```':'pre'};
const isHighlight=(el:Element)=>el.tagName==='MARK'||(el instanceof HTMLElement&&!!el.style.backgroundColor&&el.style.backgroundColor!=='transparent');
function unwrap(el:Element){el.replaceWith(...Array.from(el.childNodes));}
// DOM rewrites detach the nodes a selection points to: keep it as text offsets and put it back afterwards.
function textOffsets(root:Node){const selection=window.getSelection();if(!selection?.rangeCount)return null;const current=selection.getRangeAt(0);if(!root.contains(current.startContainer))return null;const before=document.createRange();before.selectNodeContents(root);before.setEnd(current.startContainer,current.startOffset);const start=before.toString().length;return {start,end:start+current.toString().length};}
function restoreOffsets(root:Node,offsets:{start:number;end:number}|null){if(!offsets)return;const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),range=document.createRange();range.setStart(root,0);range.collapse(true);let position=0,started=false,node=walker.nextNode() as Text|null;
  while(node){const next=position+node.length;if(!started&&offsets.start<=next){range.setStart(node,offsets.start-position);started=true;}if(started&&offsets.end<=next){range.setEnd(node,offsets.end-position);break;}position=next;node=walker.nextNode() as Text|null;}
  const selection=window.getSelection();selection?.removeAllRanges();selection?.addRange(range);}

function RichEditor({note,onRemove}:{note:Note;onRemove:()=>void}){
  const {data,update,toast,saving,flush}=useStore(),editor=useRef<HTMLDivElement>(null),upload=useRef<HTMLInputElement>(null),range=useRef<Range|null>(null),pending=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),alive=useRef(true);
  const [title,setTitle]=useState(note.title),[count,setCount]=useState(noteText(note.body,note.format).trim().split(/\s+/).filter(Boolean).length),[uploading,setUploading]=useState(false),[active,setActive]=useState<string[]>([]),[font,setFont]=useState(''),[size,setSize]=useState('3'),[editing,setEditing]=useState(false);
  const latestHtml=useRef(note.format==='html'?cleanNoteHtml(note.body):plainNoteHtml(note.body)),dirty=useRef(false);
  const patch=(value:Partial<Note>)=>update(d=>({...d,notes:d.notes.map(n=>n.id===note.id?{...n,...value,updatedAt:now()}:n)}));
  const persist=()=>{clearTimeout(pending.current);if(dirty.current){dirty.current=false;patch({body:latestHtml.current,format:'html'});}void flush().then(()=>{if(alive.current&&!dirty.current)setEditing(false);}).catch(e=>{if(alive.current)toast(errorText(e),true);});};
  const save=()=>{if(!editor.current)return;const anchor=window.getSelection()?.anchorNode;if(anchor?.nodeType===Node.TEXT_NODE&&anchor.parentNode===editor.current)exec('formatBlock','p');const html=editor.current.innerHTML,otherSize=data.notes.reduce((sum,n)=>sum+(n.id===note.id?0:n.body.length),0);if(html.length>NOTE_LIMIT||otherSize+html.length>40_000_000){toast(html.length>NOTE_LIMIT?'Cette note atteint la limite de 8 Mo.':'Les notes atteignent la limite de 40 Mo.',true);editor.current.innerHTML=latestHtml.current;return;}latestHtml.current=cleanNoteHtml(html);dirty.current=true;setEditing(true);setCount((editor.current.textContent||'').trim().split(/\s+/).filter(Boolean).length);clearTimeout(pending.current);pending.current=setTimeout(persist,600);};
  useEffect(()=>{alive.current=true;try{document.execCommand('defaultParagraphSeparator',false,'p');}catch{/* facultatif */}usedFonts(latestHtml.current).forEach(id=>void loadFont(id));if(editor.current)editor.current.innerHTML=latestHtml.current;const flushEditor=()=>persist();window.addEventListener('epidesk:flush-editors',flushEditor);return()=>{window.removeEventListener('epidesk:flush-editors',flushEditor);alive.current=false;persist();};},[]);

  // Selection helpers: every lookup stays inside the editor.
  const nodeAtCaret=()=>{const root=editor.current,selection=window.getSelection();if(!root||!selection?.rangeCount)return null;const node=selection.getRangeAt(0).startContainer;if(!root.contains(node))return null;return node instanceof Element?node:node.parentElement;};
  const within=(selector:string)=>{const root=editor.current,found=nodeAtCaret()?.closest(selector);return found&&root&&root!==found&&root.contains(found)?found:null;};
  const remember=()=>{const selection=window.getSelection();if(!selection?.rangeCount||!editor.current?.contains(selection.anchorNode))return;range.current=selection.getRangeAt(0).cloneRange();
    const states=INLINE_STATES.filter(c=>{try{return document.queryCommandState(c);}catch{return false;}});
    const block=within('h1,h2,pre');if(block)states.push(block.tagName.toLowerCase());if(within('blockquote'))states.push('quote');
    if(within('ul[data-checklist]')){states.push('checklist');const list=states.indexOf('insertUnorderedList');if(list>=0)states.splice(list,1);}
    const node=nodeAtCaret();let cursor:Element|null=node;while(cursor&&cursor!==editor.current){if(isHighlight(cursor)){states.push('highlight');break;}cursor=cursor.parentElement;}
    setActive(states);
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
  const toggleHighlight=()=>{restore();const root=editor.current,selection=window.getSelection();if(!root||!selection?.rangeCount)return;const current=selection.getRangeAt(0);
    const found=Array.from(root.querySelectorAll('mark,[style]')).filter(el=>isHighlight(el)&&(current.intersectsNode(el)||el.contains(current.startContainer)));
    if(found.length){const offsets=textOffsets(root);found.forEach(el=>{if(el.tagName==='MARK'||el.tagName==='SPAN')unwrap(el);else (el as HTMLElement).style.removeProperty('background-color');});restoreOffsets(root,offsets);}
    else exec('hiliteColor',HIGHLIGHT);done();};
  const toggleChecklist=()=>{restore();const list=within('ul[data-checklist]');if(list){list.removeAttribute('data-checklist');exec('insertUnorderedList');}else{if(!within('ul'))exec('insertUnorderedList');within('ul')?.setAttribute('data-checklist','');}done();};
  const insertImage=async(file:File)=>{if(uploading)return;remember();setUploading(true);try{const src=await noteImage(file);if(!alive.current)return;if(latestHtml.current.length+src.length>NOTE_LIMIT)throw new Error('Cette image dépasse la limite de 8 Mo par note.');if(data.notes.reduce((sum,n)=>sum+(n.id===note.id?latestHtml.current.length:n.body.length),0)+src.length>40_000_000)throw new Error('Les notes atteignent la limite de 40 Mo.');command('insertHTML',`<img src="${src}" alt="Image"><p><br></p>`);}catch(e){if(alive.current)toast(errorText(e),true);}finally{if(alive.current)setUploading(false);}};

  // Markdown-like shortcuts at the start of a line: "# ", "- ", "1. ", "[] ", "> ", "``` ".
  const shortcut=(e:ReactKeyboardEvent<HTMLDivElement>)=>{const root=editor.current,selection=window.getSelection();if(!root||!selection?.isCollapsed||!selection.anchorNode)return false;
    const block=nodeAtCaret()?.closest('p,div,li,h1,h2')||root;if(!root.contains(block))return false;const before=document.createRange();before.setStart(block,0);before.setEnd(selection.anchorNode,selection.anchorOffset);const action=SHORTCUTS[before.toString()];if(!action)return false;
    e.preventDefault();selection.removeAllRanges();selection.addRange(before);exec('delete');
    if(action==='list')exec('insertUnorderedList');else if(action==='ordered')exec('insertOrderedList');else if(action==='quote')exec('formatBlock','blockquote');else if(action==='checklist'){if(!within('ul'))exec('insertUnorderedList');within('ul')?.setAttribute('data-checklist','');}else exec('formatBlock',action);
    done();return true;};
  const keyDown=(e:ReactKeyboardEvent<HTMLDivElement>)=>{
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();persist();return;}
    if(e.key===' '&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&shortcut(e))return;
    if(e.key==='Tab'){if(within('li')){e.preventDefault();exec(e.shiftKey?'outdent':'indent');done();}else if(within('pre')&&!e.shiftKey){e.preventDefault();exec('insertText','  ');}return;}
    if(e.key==='Enter'&&within('ul[data-checklist]'))setTimeout(()=>{const item=within('li');if(item?.hasAttribute('data-checked')){item.removeAttribute('data-checked');save();}},0);
  };
  const click=(e:ReactMouseEvent<HTMLDivElement>)=>{const target=e.target as Element,link=target.closest('a');
    if(link&&(e.ctrlKey||e.metaKey)){e.preventDefault();void openLink(link.getAttribute('href')||'').catch(error=>toast(errorText(error),true));return;}
    const item=target.closest('li');if(item?.parentElement?.hasAttribute('data-checklist')&&e.clientX-item.getBoundingClientRect().left<26){e.preventDefault();item.toggleAttribute('data-checked');if(item.hasAttribute('data-checked'))item.setAttribute('data-checked','true');save();}};

  const groups:Tool[][]=[
    [{label:'Gras',key:'bold',icon:Bold,run:()=>command('bold')},{label:'Italique',key:'italic',icon:Italic,run:()=>command('italic')},{label:'Souligner',key:'underline',icon:Underline,run:()=>command('underline')},{label:'Barrer',key:'strikeThrough',icon:Strikethrough,run:()=>command('strikeThrough')},{label:'Surligner',key:'highlight',icon:Highlighter,run:toggleHighlight}],
    [{label:'Titre 1',key:'h1',icon:Heading1,size:18,run:()=>toggleBlock('h1')},{label:'Titre 2',key:'h2',icon:Heading2,size:18,run:()=>toggleBlock('h2')},{label:'Paragraphe',key:'p',icon:Pilcrow,run:()=>command('formatBlock','p')}],
    [{label:'Liste à puces',key:'insertUnorderedList',icon:List,size:17,run:()=>command('insertUnorderedList')},{label:'Liste numérotée',key:'insertOrderedList',icon:ListOrdered,size:17,run:()=>command('insertOrderedList')},{label:'Liste de tâches',key:'checklist',icon:ListChecks,size:17,run:toggleChecklist},{label:'Citation',key:'quote',icon:Quote,run:toggleQuote},{label:'Bloc de code',key:'pre',icon:Code2,size:17,run:()=>toggleBlock('pre')},{label:'Séparateur',key:'hr',icon:SeparatorHorizontal,size:17,run:()=>command('insertHTML','<hr><p><br></p>')}],
  ];
  return <section className="notes-v3-editor"><div className="notes-v3-editor-head"><span className={`note-v3-status ${saving||editing?'is-saving':''}`}><Check size={13}/>{saving||editing?'Enregistrement…':'Enregistré'}</span><div className="row"><IconButton label={note.pinned?'Désépingler la note':'Épingler la note'} className={note.pinned?'selected':''} onClick={()=>{persist();patch({pinned:!note.pinned});}}><Pin size={16} fill={note.pinned?'currentColor':'none'}/></IconButton><IconButton label="Supprimer la note" onClick={()=>{persist();onRemove();}}><Trash2 size={16}/></IconButton></div></div>
    <div className="notes-v3-formatbar" role="toolbar" aria-label="Mise en forme"><div className="notes-v3-tools notes-v3-type"><Select className="notes-font-select" label="Police du texte sélectionné" value={font} placeholder="Police" options={[{value:'',label:'Police de la note'},...fontChoices.map(item=>({value:item.id,label:item.name.replace(' (par défaut)','')}))]} onChange={id=>{if(id){void loadFont(id).then(()=>undefined);command('fontName',fontFamily(id));setFont(id);}else command('fontName','inherit');}}/><Select className="notes-size-select" label="Taille du texte sélectionné" value={size} options={[{value:'2',label:'Petit'},{value:'3',label:'Normal'},{value:'4',label:'Moyen'},{value:'5',label:'Grand'},{value:'6',label:'Très grand'}]} onChange={value=>{command('fontSize',value);setSize(value);}}/></div>{groups.map((group,index)=><div className="notes-v3-tools" key={index}>{group.map(t=><IconButton key={t.key} label={t.label} className={active.includes(t.key)?'selected':''} aria-pressed={['p','hr'].includes(t.key)?undefined:active.includes(t.key)} onMouseDown={e=>e.preventDefault()} onClick={t.run}><t.icon size={t.size||16}/></IconButton>)}</div>)}
    <div className="notes-v3-tools"><IconButton label="Ajouter une image" disabled={uploading} onMouseDown={e=>e.preventDefault()} onClick={()=>{remember();upload.current?.click();}}><ImagePlus size={17}/></IconButton><input hidden ref={upload} type="file" accept="image/png,image/jpeg,image/webp" aria-label="Image de la note" onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void insertImage(file);}}/></div><span className="spacer"/><div className="notes-v3-tools"><IconButton label="Annuler la modification" onMouseDown={e=>e.preventDefault()} onClick={()=>command('undo')}><Undo2 size={16}/></IconButton><IconButton label="Rétablir" onMouseDown={e=>e.preventDefault()} onClick={()=>command('redo')}><Redo2 size={16}/></IconButton></div></div>
    <div className="notes-v3-paper"><input className="notes-v3-title" aria-label="Titre de la note" maxLength={160} placeholder="Sans titre" value={title} onChange={e=>{setTitle(e.target.value);patch({title:e.target.value.trim()||'Sans titre'});}} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();editor.current?.focus();}}}/>
    <div ref={editor} className="notes-v3-content" role="textbox" aria-label="Contenu de la note" aria-multiline="true" contentEditable suppressContentEditableWarning spellCheck={data.settings.spellcheck} data-placeholder="Écris ici… (# titre, - liste, [] tâche, > citation)" onInput={save} onBlur={persist} onKeyDown={keyDown} onClick={click} onPaste={e=>{e.preventDefault();const image=[...e.clipboardData.files].find(f=>f.type.startsWith('image/'));if(image){void insertImage(image);return;}const html=e.clipboardData.getData('text/html');command('insertHTML',html?cleanNoteHtml(html):plainNoteHtml(e.clipboardData.getData('text/plain')));}} onDrop={e=>{const file=[...e.dataTransfer.files].find(f=>f.type.startsWith('image/'));if(file){e.preventDefault();void insertImage(file);}else if(e.dataTransfer.files.length)e.preventDefault();}}/></div><div className="notes-v3-bottom"><span>{uploading?'Optimisation de l’image…':'Ctrl+clic pour ouvrir un lien · Tab pour indenter une liste'}</span><span>{count} mot{count>1?'s':''} · {Math.max(1,Math.round(count/220))} min de lecture</span></div>
  </section>;
}
