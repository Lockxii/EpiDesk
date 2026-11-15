import {useId,useLayoutEffect,useRef,useState} from 'react';
import {Check,Palette,X} from 'lucide-react';
import './color-picker.css';

const defaults=['#6586ff','#43bda2','#e7b953','#ef8d61','#c78aef','#ed7d9a','#8ca2b9','#3462d4','#21856f','#b48a32','#b7593c','#8a57b5','#b54d71','#576f88'];
const valid=(value:string)=>/^#[0-9a-f]{6}$/i.test(value);

export function ColorPicker({value,onChange,colors=defaults,label='Couleur',allowNone=false,compact=false,id:triggerId,'aria-labelledby':labelledBy,'aria-describedby':describedBy}:{value:string;onChange:(value:string)=>void;colors?:string[];label?:string;allowNone?:boolean;compact?:boolean;id?:string;'aria-labelledby'?:string;'aria-describedby'?:string}){
  const [open,setOpen]=useState(false),[draft,setDraft]=useState(value||'#6586ff');
  const root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),popup=useRef<HTMLDivElement>(null),id=useId();
  const palette=Array.from(new Set([...colors,...defaults].filter(valid).map(color=>color.toLowerCase()))).slice(0,28);
  const close=()=>{setOpen(false);trigger.current?.focus();};
  const choose=(color:string)=>{onChange(color);close();};
  useLayoutEffect(()=>{
    if(!open||!popup.current||!trigger.current)return;
    const menu=popup.current;
    const place=()=>{const rect=trigger.current!.getBoundingClientRect(),width=Math.min(286,innerWidth-24);Object.assign(menu.style,{width:`${width}px`,maxHeight:`${innerHeight-24}px`});const height=menu.getBoundingClientRect().height,below=innerHeight-rect.bottom-12,above=rect.top-12;Object.assign(menu.style,{left:`${Math.max(12,Math.min(rect.left,innerWidth-width-12))}px`,top:`${Math.max(12,Math.min(below<height&&above>below?rect.top-height-7:rect.bottom+7,innerHeight-height-12))}px`,width:`${width}px`,maxHeight:`${innerHeight-24}px`});};
    menu.showPopover();place();
    menu.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus();
    const outside=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node))setOpen(false);};
    const scroll=(event:Event)=>{if(!menu.contains(event.target as Node))place();};
    window.addEventListener('resize',place);document.addEventListener('pointerdown',outside);document.addEventListener('scroll',scroll,true);
    return()=>{window.removeEventListener('resize',place);document.removeEventListener('pointerdown',outside);document.removeEventListener('scroll',scroll,true);if(menu.matches(':popover-open'))menu.hidePopover();};
  },[open]);
  return <div className={`color-picker ${compact?'is-compact':''}`} ref={root} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node))setOpen(false);}} onKeyDown={event=>{if(event.key==='Escape'&&open){event.preventDefault();event.stopPropagation();close();}}}>
    <button type="button" ref={trigger} id={triggerId} className="color-trigger" aria-label={label} aria-labelledby={labelledBy} aria-describedby={describedBy} aria-haspopup="dialog" aria-expanded={open} aria-controls={open?id:undefined} onClick={()=>{setDraft(value||'#6586ff');setOpen(!open);}}>
      <span className={`color-preview ${!value?'is-empty':''}`} style={value?{background:value}:undefined}>{!value&&<Palette size={13}/>}</span>{!compact&&<span>{value?value.toUpperCase():'Sans couleur'}</span>}{compact&&value&&<Palette size={14}/> }
    </button>
    {open&&<div ref={popup} id={id} popover="manual" role="dialog" aria-label={label} className="color-popup" onKeyDown={event=>{if(event.key==='Enter'&&event.target instanceof HTMLInputElement){event.preventDefault();event.stopPropagation();if(valid(draft))choose(draft.toLowerCase());}}}>
      <div className="color-popup-head"><strong>{label}</strong><button type="button" aria-label="Fermer la palette" onClick={close}><X size={15}/></button></div>
      <div className="color-grid" aria-label="Palette" onKeyDown={event=>{const buttons=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button')),index=buttons.indexOf(event.target as HTMLButtonElement);let next=index;if(event.key==='ArrowRight')next++;else if(event.key==='ArrowLeft')next--;else if(event.key==='ArrowDown')next+=7;else if(event.key==='ArrowUp')next-=7;else return;event.preventDefault();buttons[(next+buttons.length)%buttons.length]?.focus();}}>{palette.map(color=><button type="button" key={color} className="color-swatch" style={{background:color}} title={color.toUpperCase()} aria-label={`Couleur ${color}`} aria-pressed={value.toLowerCase()===color} onClick={()=>choose(color)}>{value.toLowerCase()===color&&<Check size={15}/>}</button>)}</div>
      <div className="color-custom"><span style={{background:valid(draft)?draft:'transparent'}}/><input className="color-hex" aria-label="Code hexadécimal" value={draft} maxLength={7} spellCheck={false} autoComplete="off" onChange={event=>setDraft(event.target.value.startsWith('#')?event.target.value:'#'+event.target.value)} /><button type="button" disabled={!valid(draft)} onClick={()=>choose(draft.toLowerCase())}>Appliquer</button></div>
      {allowNone&&<button type="button" className="color-clear" aria-pressed={!value} onClick={()=>choose('')}><X size={13}/>Sans couleur</button>}
    </div>}
  </div>;
}
