import {useLayoutEffect,useRef,useState} from 'react';
import type {CSSProperties,KeyboardEvent,PointerEvent} from 'react';
import './sidebar-resize.css';

/** A narrow drag target on the existing divider; widths stay local to this computer. */
export function useSidebarResize(key:string,initial:number,min=180,max=460){
  const [preferred,setPreferred]=useState(()=>{try{const saved=Number(localStorage.getItem(key));return saved>=min&&saved<=max?saved:initial;}catch{return initial;}});
  const [available,setAvailable]=useState(max),container=useRef<HTMLDivElement>(null),drag=useRef<{x:number;width:number}|null>(null);
  const upper=Math.max(min,Math.min(max,available)),width=Math.max(min,Math.min(preferred,upper));
  useLayoutEffect(()=>{const root=container.current;if(!root)return;const measure=()=>setAvailable(Math.max(min,root.clientWidth-380));measure();const observer=new ResizeObserver(measure);observer.observe(root);return()=>observer.disconnect();});
  const change=(value:number)=>{const next=Math.max(min,Math.min(Math.round(value),upper));setPreferred(next);try{localStorage.setItem(key,String(next));}catch{/* optional layout preference */}};
  const onKeyDown=(event:KeyboardEvent<HTMLDivElement>)=>{let next=width;if(event.key==='ArrowLeft')next-=event.shiftKey?40:10;else if(event.key==='ArrowRight')next+=event.shiftKey?40:10;else if(event.key==='Home')next=min;else if(event.key==='End')next=upper;else return;event.preventDefault();change(next);};
  const onPointerDown=(event:PointerEvent<HTMLDivElement>)=>{if(event.button!==0)return;event.preventDefault();event.currentTarget.focus();event.currentTarget.setPointerCapture(event.pointerId);drag.current={x:event.clientX,width};};
  const onPointerMove=(event:PointerEvent<HTMLDivElement>)=>{if(drag.current)change(drag.current.width+event.clientX-drag.current.x);};
  const onPointerUp=()=>{drag.current=null;};
  return {container,style:{position:'relative',gridTemplateColumns:`${width}px minmax(0,1fr)`} as CSSProperties,
    handle:{role:'separator' as const,tabIndex:0,'aria-orientation':'vertical' as const,'aria-valuemin':min,'aria-valuemax':upper,'aria-valuenow':width,'aria-valuetext':`${width} pixels`,className:'sidebar-resize-handle',style:{left:width-5} as CSSProperties,onKeyDown,onPointerDown,onPointerMove,onPointerUp,onLostPointerCapture:onPointerUp,onDoubleClick:()=>change(initial)}};
}
