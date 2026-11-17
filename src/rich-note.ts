import { fontChoices } from './fonts';
import { isMediaName, mediaUrl } from './media';
const fontByFace=(face:string)=>{const clean=face.replace(/["']/g,'').trim().toLowerCase();return fontChoices.find(font=>font.family.replace(/["']/g,'').toLowerCase()===clean||font.family.replace(/["']/g,'').split(',')[0].trim().toLowerCase()===clean);};
export const usedFonts=(html:string)=>[...new Set([...html.matchAll(/data-font="([a-z0-9-]+)"/g)].map(match=>match[1]))];
const tags=new Set(['P','DIV','BR','STRONG','B','EM','I','U','S','H1','H2','H3','UL','OL','LI','BLOCKQUOTE','PRE','CODE','MARK','HR','IMG','A']);
const aliases:Record<string,string>={STRIKE:'S',DEL:'S'};
const blocked=new Set(['SCRIPT','STYLE','IFRAME','OBJECT','EMBED','SVG','MATH','FORM','INPUT','BUTTON','TEXTAREA','VIDEO','AUDIO','LINK','META','BASE']);
export const NOTE_LIMIT=8_000_000;
/** Yellow of the first highlights, stored as <mark>: still read, still kept. */
export const HIGHLIGHT='#ffe08a';
export type Swatch={value:string;name:string};
// Text colours: mid tones, readable on the dark and on the light theme. Highlights are translucent, so the text keeps the theme's colour over them.
export const TEXT_COLORS:Swatch[]=[{value:'rgb(229, 72, 77)',name:'Rouge'},{value:'rgb(232, 113, 10)',name:'Orange'},{value:'rgb(202, 138, 4)',name:'Ambre'},{value:'rgb(47, 158, 68)',name:'Vert'},{value:'rgb(12, 148, 136)',name:'Turquoise'},{value:'rgb(59, 111, 245)',name:'Bleu'},{value:'rgb(139, 92, 246)',name:'Violet'},{value:'rgb(214, 64, 159)',name:'Rose'},{value:'rgb(134, 142, 150)',name:'Gris'}];
export const HIGHLIGHT_COLORS:Swatch[]=[{value:'rgba(250, 204, 21, 0.42)',name:'Jaune'},{value:'rgba(251, 146, 60, 0.42)',name:'Orange'},{value:'rgba(248, 113, 113, 0.4)',name:'Rouge'},{value:'rgba(244, 114, 182, 0.4)',name:'Rose'},{value:'rgba(167, 139, 250, 0.42)',name:'Violet'},{value:'rgba(96, 165, 250, 0.42)',name:'Bleu'},{value:'rgba(45, 212, 191, 0.4)',name:'Turquoise'},{value:'rgba(74, 222, 128, 0.4)',name:'Vert'},{value:'rgba(148, 163, 184, 0.42)',name:'Gris'}];
/** A colour a note may keep: hex, or rgb()/rgba() with plain numbers. Anything else (names, var(), url(), expressions) gives ''. */
export function noteColor(value:string){
  const v=value.trim().toLowerCase();if(v.length>40)return '';
  if(/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(v))return v;
  const rgb=/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*(0|1|0?\.\d{1,4}|1\.0+)\s*)?\)$/.exec(v);
  return rgb&&rgb.slice(1,4).every(n=>Number(n)<=255)?v:'';
}
/** Text colour and highlight of a `style` attribute; every other property is dropped. */
export function noteColors(style:string):{color?:string;background?:string}{
  const found:{color?:string;background?:string}={};
  for(const part of style.slice(0,2000).split(';')){const at=part.indexOf(':');if(at<0)continue;const name=part.slice(0,at).trim().toLowerCase(),value=noteColor(part.slice(at+1).replace(/!important\s*$/i,''));
    if(!value)continue;if(name==='color')found.color=value;else if(name==='background-color'||name==='background')found.background=value;}
  return found;
}
/** Same colour, whatever the spacing or the way the alpha is written (".4", "0.4"). */
export const sameColor=(a:string,b:string)=>{const parts=(v:string)=>(v.match(/\d*\.?\d+/g)||[]).map(Number).join(',');return !!a&&!!b&&(a.startsWith('#')||b.startsWith('#')?a.toLowerCase()===b.toLowerCase():parts(a)===parts(b)&&a.startsWith('rgba')===b.startsWith('rgba'));};
const INLINE=new Set(['SPAN','STRONG','B','EM','I','U','S','MARK','CODE','A']);
const safeHref=(value:string)=>{const href=value.trim();return /^(https?:\/\/|mailto:)[^\s<>"']+$/i.test(href)?href:'';};
export function plainNoteHtml(value:string){const node=document.createElement('div');node.textContent=value;return node.innerHTML.replace(/\r?\n/g,'<br>');}
export function cleanNoteHtml(value:string):string{
  const parsed=document.createElement('template');parsed.innerHTML=value.slice(0,NOTE_LIMIT);
  const clean=(node:Node):Node|null=>{
    if(node.nodeType===Node.TEXT_NODE)return document.createTextNode(node.textContent||'');
    if(!(node instanceof Element)||blocked.has(node.tagName))return null;
    if(node.tagName==='IMG'){
      // Stored image (desktop): only the file name is kept, the address is added when the note is displayed.
      const media=node.getAttribute('data-media')||'';
      if(isMediaName(media)){const img=document.createElement('img');img.setAttribute('data-media',media);img.alt=(node.getAttribute('alt')||'Image').slice(0,160);img.loading='lazy';img.decoding='async';return img;}
      const src=node.getAttribute('src')||'';
      if(src.length>750_000||!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(src))return null;
      const img=document.createElement('img');img.src=src;img.alt=(node.getAttribute('alt')||'Image').slice(0,160);img.loading='lazy';img.decoding='async';return img;
    }
    // Only the text colour and the highlight survive from `style`, and only on inline elements. The first yellow highlight still becomes <mark>.
    const style=node.getAttribute('style')||'',highlight=/background(?:-color)?\s*:\s*(?:rgb\(255,\s*224,\s*138\)|#ffe08a|rgb\(255,\s*255,\s*0\)|yellow)\s*(?:;|$)/i.test(style);
    const colors=noteColors(style);if(node.tagName==='FONT'&&!colors.color)colors.color=noteColor(node.getAttribute('color')||'')||undefined;
    if(highlight)delete colors.background;
    const paint=(el:HTMLElement)=>{if(colors.color)el.style.setProperty('color',colors.color);if(colors.background)el.style.setProperty('background-color',colors.background);};
    const marked=(result:Node)=>{if(!highlight)return result;const mark=document.createElement('mark');mark.appendChild(result);return mark;};
    if(node.tagName==='FONT'||node.tagName==='SPAN'){
      const font=node.tagName==='FONT'?fontByFace(node.getAttribute('face')||''):fontChoices.find(item=>item.id===node.getAttribute('data-font'));
      const size=node.getAttribute(node.tagName==='FONT'?'size':'data-size')||'';
      const span=document.createElement('span');
      if(font){span.setAttribute('data-font',font.id);span.style.fontFamily=font.family;}
      if(/^[1-7]$/.test(size)&&size!=='3')span.setAttribute('data-size',size);
      paint(span);
      const holder:Node=span.attributes.length?span:document.createDocumentFragment();
      node.childNodes.forEach(child=>{const safe=clean(child);if(safe)holder.appendChild(safe);});return marked(holder);
    }
    const tag=aliases[node.tagName]||node.tagName,href=tag==='A'?safeHref(node.getAttribute('href')||''):'';
    const keep=tags.has(tag)&&(tag!=='A'||!!href);
    const result=keep?document.createElement(tag.toLowerCase()):document.createDocumentFragment();
    if(result instanceof HTMLElement){
      if(tag==='A'){result.setAttribute('href',href);result.setAttribute('rel','noopener noreferrer');}
      if(tag==='UL'&&node.hasAttribute('data-checklist'))result.setAttribute('data-checklist','');
      if(tag==='LI'&&node.getAttribute('data-checked')==='true')result.setAttribute('data-checked','true');
      if(INLINE.has(tag))paint(result);
    }
    node.childNodes.forEach(child=>{const safe=clean(child);if(safe)result.appendChild(safe);});
    return tag==='MARK'?result:marked(result);
  };
  const result=document.createElement('div');parsed.content.childNodes.forEach(child=>{const safe=clean(child);if(safe)result.appendChild(safe);});
  result.querySelectorAll('p:empty').forEach(p=>p.remove());return result.innerHTML;
}
export function noteText(body:string,format='plain'){
  if(format!=='html')return body;
  const reduced=body.replace(/<img\b[^>]*>/gi,' ').replace(/<\/(p|div|li|h1|h2|h3|blockquote|pre)>|<br\s*\/?>/gi,' ');
  const element=document.createElement('template');element.innerHTML=reduced;return element.content.textContent||'';
}
const MEDIA_TAG=/<img data-media="([a-f0-9]{32}\.(?:png|jpg|webp))"/g;
/** File names of the stored images a note references. */
export const noteMediaNames=(html:string)=>[...html.matchAll(MEDIA_TAG)].map(match=>match[1]);
/** Stored form -> displayable form: gives every stored image its address. */
export const hydrateNoteHtml=(html:string)=>html.includes('data-media=')?html.replace(MEDIA_TAG,(tag,name:string)=>{const url=mediaUrl(name);return url?`${tag} src="${url}"`:tag;}):html;
/** Moves inline images to files through `store`; an image that cannot be stored stays inline. */
export async function externalizeNoteImages(html:string,store:(dataUrl:string)=>Promise<string>):Promise<string>{
  if(!html.includes('data:image/'))return html;
  const holder=document.createElement('template');holder.innerHTML=html;let changed=false;
  for(const img of Array.from(holder.content.querySelectorAll('img'))){const src=img.getAttribute('src')||'';if(!src.startsWith('data:image/'))continue;try{const name=await store(src);if(!isMediaName(name))continue;img.removeAttribute('src');img.setAttribute('data-media',name);changed=true;}catch{/* this image stays inline */}}
  return changed?cleanNoteHtml(holder.innerHTML):html;
}
/** The reverse, for a self-contained export: stored images come back inline. */
export async function inlineNoteImages(html:string,read:(name:string)=>Promise<string>):Promise<string>{
  if(!html.includes('data-media='))return html;
  const holder=document.createElement('template');holder.innerHTML=html;
  for(const img of Array.from(holder.content.querySelectorAll('img[data-media]'))){const name=img.getAttribute('data-media')||'';if(!isMediaName(name))continue;try{const data=await read(name);if(/^data:image\/(png|jpeg|webp);base64,/.test(data)){img.setAttribute('src',data);img.removeAttribute('data-media');}}catch{/* missing file: the reference is kept */}}
  return holder.innerHTML;
}
/** Markdown rendering of a note, for export. */
export function noteMarkdown(html:string):string{
  const holder=document.createElement('template');holder.innerHTML=html;
  const escape=(text:string)=>text.replace(/([\\`*_\[\]<>])/g,'\\$1');
  const inline=(node:Node):string=>{
    if(node.nodeType===Node.TEXT_NODE)return escape((node.textContent||'').replace(/\s+/g,' '));
    if(!(node instanceof Element))return '';
    const inner=()=>Array.from(node.childNodes).map(inline).join(''),wrap=(mark:string)=>{const text=inner();return text.trim()?`${mark}${text.trim()}${mark}`:text;};
    switch(node.tagName){
      case 'BR':return '  \n';
      case 'B':case 'STRONG':return wrap('**');
      case 'I':case 'EM':return wrap('*');
      case 'S':return wrap('~~');
      case 'MARK':return wrap('==');
      case 'CODE':return `\`${node.textContent||''}\``;
      case 'A':return `[${inner()}](${node.getAttribute('href')||''})`;
      case 'IMG':return `![${escape(node.getAttribute('alt')||'Image')}](${node.getAttribute('src')||''})`;
      default:return inner();
    }
  };
  const list=(el:Element,depth:number):string=>Array.from(el.children).filter(child=>child.tagName==='LI').map((item,index)=>{
    const marker=el.tagName==='OL'?`${index+1}. `:el.hasAttribute('data-checklist')?`- [${item.getAttribute('data-checked')==='true'?'x':' '}] `:'- ';
    const text=Array.from(item.childNodes).filter(child=>!(child instanceof Element&&['UL','OL'].includes(child.tagName))).map(inline).join('').trim();
    const nested=Array.from(item.children).filter(child=>['UL','OL'].includes(child.tagName)).map(child=>list(child,depth+1)).join('');
    return `${'  '.repeat(depth)}${marker}${text}\n${nested}`;
  }).join('');
  const block=(node:Node):string=>{
    if(node.nodeType===Node.TEXT_NODE)return (node.textContent||'').trim()?`${inline(node).trim()}\n\n`:'';
    if(!(node instanceof Element))return '';
    switch(node.tagName){
      case 'H1':return `# ${inline(node).trim()}\n\n`;
      case 'H2':return `## ${inline(node).trim()}\n\n`;
      case 'H3':return `### ${inline(node).trim()}\n\n`;
      case 'UL':case 'OL':return `${list(node,0)}\n`;
      case 'BLOCKQUOTE':return `${Array.from(node.childNodes).map(block).join('').trim().split('\n').map(line=>`> ${line}`.trimEnd()).join('\n')}\n\n`;
      case 'PRE':return `\`\`\`\n${(node.textContent||'').replace(/\n$/,'')}\n\`\`\`\n\n`;
      case 'HR':return '---\n\n';
      case 'P':case 'DIV':{if(Array.from(node.children).some(child=>['P','DIV','UL','OL','H1','H2','H3','PRE','BLOCKQUOTE'].includes(child.tagName)))return Array.from(node.childNodes).map(block).join('');const text=inline(node).trim();return text?`${text}\n\n`:'';}
      default:{const text=inline(node).trim();return text?`${text}\n\n`:'';}
    }
  };
  return Array.from(holder.content.childNodes).map(block).join('').replace(/\n{3,}/g,'\n\n').trim()+'\n';
}
export async function compressImage(file:File,maxSide=1400,maxLength=680_000):Promise<string>{
  if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>12*1024*1024)throw new Error('Choisis une image PNG, JPG ou WebP de moins de 12 Mo.');
  const url=URL.createObjectURL(file);
  try{
    const img=new Image();img.src=url;await img.decode();
    if(!img.width||!img.height||img.width*img.height>40_000_000)throw new Error('Image trop grande.');
    const scale=Math.min(1,maxSide/Math.max(img.width,img.height)),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(img.width*scale));canvas.height=Math.max(1,Math.round(img.height*scale));
    const context=canvas.getContext('2d');if(!context)throw new Error('Image indisponible');context.drawImage(img,0,0,canvas.width,canvas.height);
    let encoded=canvas.toDataURL('image/webp',.82);for(const quality of [.65,.48,.3]){if(encoded.length<=maxLength)break;encoded=canvas.toDataURL('image/webp',quality);}
    if(encoded.length>maxLength)throw new Error('Cette image reste trop volumineuse. Choisis une image plus petite.');
    return encoded;
  }finally{URL.revokeObjectURL(url);}
}
export const noteImage=(file:File)=>compressImage(file);
