import { Children,cloneElement,isValidElement,useCallback,useEffect,useLayoutEffect,useId,useRef,useState } from 'react';
import type { ButtonHTMLAttributes,ReactNode } from 'react';
import { X, Code2, Terminal, Globe, Layers, Shield, Cpu, Sparkles,Check,ChevronDown } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useStore } from './store';
import type { Project } from './model';
import { detectProjectTech } from './project-tech';

/** A callback whose identity never changes but which always runs the latest version: lets memoized children skip re-renders. */
export function useStable<A extends unknown[],R>(fn:(...args:A)=>R):(...args:A)=>R{const ref=useRef(fn);ref.current=fn;return useCallback((...args:A)=>ref.current(...args),[]);}
export function Button({variant='secondary',className='',children,...props}:ButtonHTMLAttributes<HTMLButtonElement>&{variant?:'primary'|'secondary'|'ghost'|'danger'}){return <button type="button" className={`button ${variant} ${className}`} {...props}>{children}</button>;}
export function IconButton({label,className='',children,...props}:ButtonHTMLAttributes<HTMLButtonElement>&{label:string}){return <button type="button" className={`icon-button ${className}`} aria-label={label} title={label} {...props}>{children}</button>;}
export function Modal({title,onClose,children,wide=false,icon}:{title:string;onClose:()=>void;children:ReactNode;wide?:boolean;icon?:ReactNode}){
  const ref=useRef<HTMLDialogElement>(null),heading=useId();
  useLayoutEffect(()=>{const dialog=ref.current;if(!dialog)return;dialog.showModal();return()=>{
    if(dialog.open&&document.documentElement.dataset.motion!=='reduce'&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
      const rect=dialog.getBoundingClientRect(),ghost=document.createElement('div');ghost.className=`modal ${wide?'wide':''} modal-exit-snapshot`;ghost.setAttribute('aria-hidden','true');ghost.inert=true;ghost.append(...Array.from(dialog.childNodes).map(n=>n.cloneNode(true)));ghost.querySelectorAll('[id]').forEach(n=>n.removeAttribute('id'));Object.assign(ghost.style,{position:'fixed',left:`${rect.left}px`,top:`${rect.top}px`,width:`${rect.width}px`,height:`${rect.height}px`,margin:'0'});document.body.appendChild(ghost);setTimeout(()=>ghost.remove(),180);
    }dialog.close();};},[wide]);
  return <dialog ref={ref} className={`modal ${wide?'wide':''}`} aria-labelledby={heading} onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===e.currentTarget){const r=e.currentTarget.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)onClose();}}}><header className={`modal-head ${icon?'has-icon':''}`}>{icon&&<span className="modal-icon" aria-hidden="true">{icon}</span>}<h2 id={heading}>{title}</h2><IconButton label="Fermer" onClick={onClose}><X size={19}/></IconButton></header><div className="modal-body">{children}</div></dialog>;
}
export function Field({label,children,hint}:{label:string;children:ReactNode;hint?:string}){
  const id=useId();let assigned=false;
  const bind=(nodes:ReactNode):ReactNode=>Children.map(nodes,child=>{
    if(!isValidElement<Record<string,unknown>>(child))return child;
    if(!assigned&&(child.type===Select||typeof child.type!=='string'&&'value' in child.props&&typeof child.props.onChange==='function'||typeof child.type==='string'&&['input','select','textarea'].includes(child.type))){
      assigned=true;return cloneElement(child,{id, 'aria-labelledby':`${id}-label`,'aria-describedby':hint?`${id}-hint`:undefined});
    }
    return child.props.children?cloneElement(child,{children:bind(child.props.children as ReactNode)}):child;
  });
  const content=bind(children);
  return <div className="field"><label id={`${id}-label`} htmlFor={id}>{label}</label>{content}{hint&&<small id={`${id}-hint`}>{hint}</small>}</div>;
}
export function Empty({icon:Icon,title,detail,action}:{icon:LucideIcon;title:string;detail?:string;action?:ReactNode}){return <div className="empty"><span className="empty-icon"><Icon size={25}/></span><h3>{title}</h3>{detail&&<p>{detail}</p>}{action}</div>;}
export function Badge({children,tone='neutral'}:{children:ReactNode;tone?:string}){return <span className={`badge ${tone}`}>{children}</span>;}
export function Brand({name,size=22}:{name:string;size?:number}){return name?<img className="brand-icon" width={size} height={size} src={`/brands/${name.toLowerCase()}.svg`} alt="" onError={e=>{e.currentTarget.style.visibility='hidden';}}/>:<Sparkles size={size}/>;}
export function Avatar({size=36}:{size?:number}){const {data}=useStore();return data.profile.avatar?<img className="avatar" src={data.profile.avatar} alt="Photo de profil" style={{width:size,height:size}}/>:<span className="avatar" style={{width:size,height:size,fontSize:size*.33}}>{(data.profile.name||'E').split(' ').slice(0,2).map(s=>s[0]).join('').toUpperCase()}</span>;}
export const projectIcons:Record<Project['icon'],LucideIcon>={code:Code2,terminal:Terminal,globe:Globe,layers:Layers,shield:Shield,cpu:Cpu};
export function ProjectIcon({project,size=22}:{project:Pick<Project,'color'|'icon'>&Partial<Pick<Project,'name'|'tags'|'iconMode'>>;size?:number}){const Icon=projectIcons[project.icon],tech=project.iconMode!=='manual'?detectProjectTech(project.name||'',project.tags):null;const [failed,setFailed]=useState('');return <span className={`project-icon ${tech?'technology-icon':''}`} title={tech?.name} style={{color:tech?.color||project.color,'--icon-color':tech?.color||project.color} as React.CSSProperties}>{tech&&failed!==tech.id?<img width={size+2} height={size+2} src={`/tech/${tech.id}.svg`} alt={tech.name} onError={()=>setFailed(tech.id)}/>:tech?<b style={{fontSize:size*.65}}>{tech.name}</b>:<Icon size={size}/>}</span>;}
export function Confirm({title,children,onClose,onConfirm,danger=true}:{title:string;children:ReactNode;onClose:()=>void;onConfirm:()=>void;danger?:boolean}){return <Modal title={title} onClose={onClose}><p className="muted confirm-copy">{children}</p><div className="form-actions"><Button onClick={onClose}>Annuler</Button><Button variant={danger?'danger':'primary'} onClick={onConfirm}>Confirmer</Button></div></Modal>;}

type SelectOption={value:string;label:string;color?:string;icon?:ReactNode};
export function Select({value,onChange,options,label,placeholder='Choisir',className='',disabled=false,id,'aria-labelledby':labelledBy,'aria-describedby':describedBy}:{value:string;onChange:(value:string)=>void;options:SelectOption[];label?:string;placeholder?:string;className?:string;disabled?:boolean;id?:string;'aria-labelledby'?:string;'aria-describedby'?:string}){
  const generatedId=useId(),listId=`${generatedId}-options`,root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),popup=useRef<HTMLDivElement>(null);
  const [open,setOpen]=useState(false),[active,setActive]=useState(0);
  const chosen=options.find(o=>o.value===value),search=useRef({text:'',at:0});
  const show=()=>{if(disabled||!options.length)return;setActive(Math.max(0,options.findIndex(o=>o.value===value)));setOpen(true);};
  const choose=(index:number)=>{if(options[index])onChange(options[index].value);setOpen(false);trigger.current?.focus();};
  useLayoutEffect(()=>{if(!open||!popup.current||!trigger.current)return;const menu=popup.current;const place=()=>{const r=trigger.current!.getBoundingClientRect(),height=Math.min(270,options.length*38+12),below=innerHeight-r.bottom-10,above=r.top-10,up=below<height&&above>below;Object.assign(menu.style,{position:'fixed',inset:'auto',left:`${Math.max(8,Math.min(r.left,innerWidth-Math.max(r.width,180)-8))}px`,top:`${up?Math.max(8,r.top-Math.min(height,above)-6):r.bottom+6}px`,width:`${Math.max(r.width,180)}px`,maxWidth:'calc(100vw - 16px)',maxHeight:`${Math.max(60,Math.min(height,up?above:below))}px`,margin:'0'});};place();if(typeof menu.showPopover==='function')menu.showPopover();const scroll=(e:Event)=>{if(!menu.contains(e.target as Node))place();};window.addEventListener('resize',place);document.addEventListener('scroll',scroll,true);return()=>{window.removeEventListener('resize',place);document.removeEventListener('scroll',scroll,true);if(menu.matches(':popover-open'))menu.hidePopover();};},[open,options.length]);
  useEffect(()=>{if(!open)return;const close=(e:PointerEvent)=>{if(!root.current?.contains(e.target as Node))setOpen(false);};document.addEventListener('pointerdown',close);return()=>document.removeEventListener('pointerdown',close);},[open]);
  useEffect(()=>{if(open&&popup.current){const item=document.getElementById(`${listId}-${active}`);if(item){const y=item.offsetTop,menu=popup.current;if(y<menu.scrollTop)menu.scrollTop=y;else if(y+item.offsetHeight>menu.scrollTop+menu.clientHeight)menu.scrollTop=y+item.offsetHeight-menu.clientHeight;}}},[active,open,listId]);
  const option=(o:SelectOption)=><>{o.icon}{o.color&&<i className="select-color" style={{background:o.color}}/>}<span>{o.label}</span></>;
  return <div ref={root} className={`custom-select ${className} ${open?'is-open':''}`} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setOpen(false);}}>
    <button ref={trigger} id={id} type="button" className="select-trigger" role="combobox" aria-label={label} aria-labelledby={labelledBy} aria-describedby={describedBy} aria-haspopup="listbox" aria-expanded={open} aria-controls={open?listId:undefined} aria-activedescendant={open?`${listId}-${active}`:undefined} disabled={disabled} onClick={()=>open?setOpen(false):show()} onKeyDown={e=>{
      if(e.key==='Escape'&&open){e.preventDefault();e.stopPropagation();setOpen(false);return;}
      if(['ArrowDown','ArrowUp','Home','End','Enter',' '].includes(e.key)){e.preventDefault();if(!open){show();return;}if(e.key==='Enter'||e.key===' ')choose(active);else if(e.key==='Home')setActive(0);else if(e.key==='End')setActive(options.length-1);else setActive(a=>(a+(e.key==='ArrowDown'?1:-1)+options.length)%options.length);}
      else if(e.key.length===1&&!e.ctrlKey&&!e.metaKey){const time=Date.now();search.current={text:(time-search.current.at<600?search.current.text:'')+e.key.toLocaleLowerCase('fr'),at:time};const match=options.findIndex(o=>o.label.toLocaleLowerCase('fr').startsWith(search.current.text));if(match>=0){if(!open)show();setActive(match);}}
    }}>{chosen?option(chosen):<span className="muted">{placeholder}</span>}<ChevronDown size={15} className="select-chevron"/></button>
    {open&&<div ref={popup} popover="manual" role="listbox" id={listId} aria-label={label||'Options'} className="select-options select-floating">{options.map((o,i)=><div role="option" id={`${listId}-${i}`} aria-selected={o.value===value} className={`select-option ${i===active?'focused':''}`} key={o.value} onPointerMove={()=>setActive(i)} onPointerDown={e=>e.preventDefault()} onClick={()=>choose(i)}>{option(o)}{o.value===value&&<Check size={15}/>}</div>)}</div>}
  </div>;
}

// Right-click menu, also opened with the Menu key or Shift+F10 on a focused element.
export type MenuEntry = { label: string; icon?: ReactNode; onSelect: () => void; danger?: boolean; disabled?: boolean; checked?: boolean; hint?: string } | { heading: string } | 'separator';
type MenuState = { x: number; y: number; items: MenuEntry[] } | null;
export function useContextMenu() {
  const [menu, setMenu] = useState<MenuState>(null);
  const open = (event: { preventDefault: () => void; stopPropagation?: () => void; clientX: number; clientY: number; currentTarget: EventTarget }, items: MenuEntry[]) => {
    event.preventDefault(); event.stopPropagation?.();
    let { clientX: x, clientY: y } = event;
    if (!x && !y && event.currentTarget instanceof Element) { const rect = event.currentTarget.getBoundingClientRect(); x = rect.left + 16; y = rect.top + 16; }
    setMenu({ x, y, items });
  };
  return { open, menu: menu && <ContextMenu {...menu} onClose={() => setMenu(null)} /> };
}
function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuEntry[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null), restore = useRef<Element | null>(document.activeElement);
  const actionable = items.map((item, index) => typeof item === 'object' && 'label' in item && !item.disabled ? index : -1).filter(index => index >= 0);
  const [active, setActive] = useState(actionable[0] ?? -1);
  const close = (focusBack = true) => { onClose(); if (focusBack && restore.current instanceof HTMLElement) restore.current.focus(); };
  useLayoutEffect(() => {
    const menu = ref.current; if (!menu) return;
    if (typeof menu.showPopover === 'function') menu.showPopover();
    const width = menu.offsetWidth, height = menu.offsetHeight;
    Object.assign(menu.style, { left: `${Math.max(8, Math.min(x, innerWidth - width - 8))}px`, top: `${Math.max(8, y + height > innerHeight - 8 ? y - height : y)}px` });
    menu.focus();
    const away = (event: PointerEvent) => { if (!menu.contains(event.target as Node)) close(false); };
    const dismiss = () => close(false);
    document.addEventListener('pointerdown', away, true); window.addEventListener('blur', dismiss); window.addEventListener('resize', dismiss); document.addEventListener('scroll', dismiss, true);
    return () => { document.removeEventListener('pointerdown', away, true); window.removeEventListener('blur', dismiss); window.removeEventListener('resize', dismiss); document.removeEventListener('scroll', dismiss, true); if (menu.matches(':popover-open')) menu.hidePopover(); };
  }, []);
  const run = (index: number) => { const item = items[index]; if (typeof item === 'object' && 'label' in item && !item.disabled) { close(); item.onSelect(); } };
  const step = (delta: number) => { if (!actionable.length) return; const at = actionable.indexOf(active); setActive(actionable[(at + delta + actionable.length) % actionable.length]); };
  return <div ref={ref} popover="manual" role="menu" tabIndex={-1} className="context-menu" onContextMenu={event => event.preventDefault()} onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
    else if (event.key === 'ArrowDown') { event.preventDefault(); step(1); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); step(-1); }
    else if (event.key === 'Home') { event.preventDefault(); setActive(actionable[0]); }
    else if (event.key === 'End') { event.preventDefault(); setActive(actionable[actionable.length - 1]); }
    else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); run(active); }
    else if (event.key === 'Tab') { event.preventDefault(); close(); }
  }}>{items.map((item, index) => item === 'separator' ? <div key={index} className="context-menu-separator" role="separator" /> : 'heading' in item ? <div key={index} className="context-menu-heading" role="presentation">{item.heading}</div>
    : <div key={index} role={item.checked === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={item.checked} aria-disabled={item.disabled || undefined} className={`context-menu-item ${index === active ? 'active' : ''} ${item.danger ? 'danger' : ''} ${item.disabled ? 'disabled' : ''}`} onPointerMove={() => { if (!item.disabled) setActive(index); }} onClick={() => run(index)}>
      <span className="context-menu-icon">{item.checked ? <Check size={14} /> : item.icon}</span><span>{item.label}</span>{item.hint && <kbd>{item.hint}</kbd>}
    </div>)}</div>;
}
