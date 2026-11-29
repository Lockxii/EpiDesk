import {useLayoutEffect,useRef,type ReactNode} from 'react';

type Point={x:number;y:number};
const clamp=(n:number,max:number)=>Math.max(0,Math.min(n,max));

/** Browser companion: remember where the capsule belongs, even if its panel has to open upwards. */
export function FocusWidgetPreview({visible,children}:{visible:boolean;children:ReactNode}){
  const element=useRef<HTMLDivElement>(null),compact=useRef<Point|null>(null);
  useLayoutEffect(()=>{
    const el=element.current;if(!el)return;
    let mode='compact',point:Point={x:0,y:0},offset:Point={x:0,y:0};
    let gesture:{id:number;dx:number;dy:number}|null=null;
    const keepOnScreen=(p:Point,w:number,h:number):Point=>({x:clamp(p.x,innerWidth-w),y:clamp(p.y,innerHeight-h)});
    const draw=(p:Point)=>{
      point=keepOnScreen(p,el.offsetWidth,el.offsetHeight);
      el.style.left=point.x+'px';el.style.top=point.y+'px';
      if(mode!=='bubble')compact.current={x:point.x+offset.x,y:point.y+offset.y};
      el.style.setProperty('--widget-origin-x',offset.x+'px');el.style.setProperty('--widget-origin-y',offset.y+'px');
    };
    const layout=()=>{
      const w=el.offsetWidth,h=el.offsetHeight,cw=Math.min(218,innerWidth),ch=Math.min(42,innerHeight);
      const anchor=keepOnScreen(compact.current??{x:innerWidth-18-cw,y:18},cw,ch);
      const next=el.querySelector('.focus-widget.bubble')?'bubble':el.querySelector('.focus-widget.expanded')?'expanded':'compact';
      if(next==='bubble'){
        point={x:anchor.x+cw/2<innerWidth/2?6:innerWidth-w-6,y:clamp(anchor.y+(ch-h)/2,innerHeight-h)};
        offset={x:0,y:0};
      }else if(next==='expanded'&&mode!=='expanded'){
        point=keepOnScreen({x:anchor.x+cw-w,y:anchor.y},w,h);
        offset={x:anchor.x-point.x,y:anchor.y-point.y};
      }else if(next==='expanded'){
        offset={x:clamp(offset.x,w-cw),y:clamp(offset.y,h-ch)};
      }else{point=anchor;offset={x:0,y:0};}
      mode=next;draw(point);
    };
    const down=(e:PointerEvent)=>{
      if(gesture||e.button!==0||!e.isPrimary||!(e.target instanceof Element)||!e.target.closest('.focus-widget-bar')||e.target.closest('button,input,a,select,textarea'))return;
      layout();gesture={id:e.pointerId,dx:e.clientX-point.x,dy:e.clientY-point.y};
      el.setPointerCapture(e.pointerId);e.preventDefault();
    };
    const move=(e:PointerEvent)=>{if(gesture?.id===e.pointerId)draw({x:e.clientX-gesture.dx,y:e.clientY-gesture.dy});};
    const end=(e:PointerEvent)=>{if(gesture?.id===e.pointerId)gesture=null;};
    layout();
    const widget=el.querySelector('.focus-widget'),observer=new MutationObserver(layout);
    if(widget)observer.observe(widget,{attributes:true,attributeFilter:['class']});
    window.addEventListener('resize',layout);
    el.addEventListener('pointerdown',down);el.addEventListener('pointermove',move);el.addEventListener('lostpointercapture',end);
    return()=>{observer.disconnect();window.removeEventListener('resize',layout);el.removeEventListener('pointerdown',down);el.removeEventListener('pointermove',move);el.removeEventListener('lostpointercapture',end);};
  },[visible]);
  return visible?<div ref={element} className="focus-companion-preview">{children}</div>:null;
}
