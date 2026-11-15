// Polices embarquées (licence OFL, voir licenses/). Chaque police n’est téléchargée par le moteur
// qu’au moment où elle est choisie : les autres restent de simples fichiers dans le paquet.
import f0 from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url';
import f0i from '@fontsource-variable/inter/files/inter-latin-wght-italic.woff2?url';
import f1 from '@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url';
import f1i from '@fontsource-variable/geist/files/geist-latin-wght-italic.woff2?url';
import f2 from '@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2?url';
import f3 from '@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2?url';
import f3i from '@fontsource-variable/dm-sans/files/dm-sans-latin-wght-italic.woff2?url';
import f4 from '@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2?url';
import f4i from '@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-italic.woff2?url';
import f5 from '@fontsource-variable/outfit/files/outfit-latin-wght-normal.woff2?url';
import f6 from '@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2?url';
import f7 from '@fontsource-variable/nunito/files/nunito-latin-wght-normal.woff2?url';
import f7i from '@fontsource-variable/nunito/files/nunito-latin-wght-italic.woff2?url';
import f8 from '@fontsource-variable/montserrat/files/montserrat-latin-wght-normal.woff2?url';
import f8i from '@fontsource-variable/montserrat/files/montserrat-latin-wght-italic.woff2?url';
import f9 from '@fontsource-variable/work-sans/files/work-sans-latin-wght-normal.woff2?url';
import f9i from '@fontsource-variable/work-sans/files/work-sans-latin-wght-italic.woff2?url';
import f10 from '@fontsource-variable/rubik/files/rubik-latin-wght-normal.woff2?url';
import f10i from '@fontsource-variable/rubik/files/rubik-latin-wght-italic.woff2?url';
import f11 from '@fontsource-variable/source-sans-3/files/source-sans-3-latin-wght-normal.woff2?url';
import f11i from '@fontsource-variable/source-sans-3/files/source-sans-3-latin-wght-italic.woff2?url';
import f12 from '@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2?url';
import f12i from '@fontsource-variable/figtree/files/figtree-latin-wght-italic.woff2?url';
import f13 from '@fontsource-variable/lexend/files/lexend-latin-wght-normal.woff2?url';
import f14 from '@fontsource-variable/open-sans/files/open-sans-latin-wght-normal.woff2?url';
import f14i from '@fontsource-variable/open-sans/files/open-sans-latin-wght-italic.woff2?url';
import f15 from '@fontsource-variable/roboto/files/roboto-latin-wght-normal.woff2?url';
import f15i from '@fontsource-variable/roboto/files/roboto-latin-wght-italic.woff2?url';
import f16 from '@fontsource-variable/onest/files/onest-latin-wght-normal.woff2?url';
import f17 from '@fontsource-variable/sora/files/sora-latin-wght-normal.woff2?url';
import f18 from '@fontsource-variable/urbanist/files/urbanist-latin-wght-normal.woff2?url';
import f18i from '@fontsource-variable/urbanist/files/urbanist-latin-wght-italic.woff2?url';
import f19 from '@fontsource-variable/public-sans/files/public-sans-latin-wght-normal.woff2?url';
import f19i from '@fontsource-variable/public-sans/files/public-sans-latin-wght-italic.woff2?url';
import f20 from '@fontsource-variable/lora/files/lora-latin-wght-normal.woff2?url';
import f20i from '@fontsource-variable/lora/files/lora-latin-wght-italic.woff2?url';
import f21 from '@fontsource-variable/merriweather/files/merriweather-latin-wght-normal.woff2?url';
import f21i from '@fontsource-variable/merriweather/files/merriweather-latin-wght-italic.woff2?url';
import f22 from '@fontsource-variable/playfair-display/files/playfair-display-latin-wght-normal.woff2?url';
import f22i from '@fontsource-variable/playfair-display/files/playfair-display-latin-wght-italic.woff2?url';
import f23 from '@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2?url';
import f23i from '@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-italic.woff2?url';
import f24 from '@fontsource-variable/fira-code/files/fira-code-latin-wght-normal.woff2?url';
import atkinson400 from '@fontsource/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-400-normal.woff2?url';
import atkinson700 from '@fontsource/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-700-normal.woff2?url';
import dyslexic400 from '@fontsource/opendyslexic/files/opendyslexic-latin-400-normal.woff2?url';
import dyslexic700 from '@fontsource/opendyslexic/files/opendyslexic-latin-700-normal.woff2?url';

export type FontFaceFile={url:string;weight:string;style:'normal'|'italic'};
export type FontChoice={id:string;name:string;group:string;family:string;faces?:FontFaceFile[]};
export const fontChoices:FontChoice[]=[
  {id:'poppins',name:'Poppins (par défaut)',group:'Epitech',family:"'Poppins'"},
  {id:'ibm-plex-sans',name:'IBM Plex Sans',group:'Epitech',family:"'IBM Plex Sans'"},
  {id:'inter',name:'Inter',group:'Sans-serif',family:"'EpiDesk Inter'",faces:[{url:f0,weight:'100 900',style:'normal'},{url:f0i,weight:'100 900',style:'italic'}]},
  {id:'geist',name:'Geist',group:'Sans-serif',family:"'EpiDesk Geist'",faces:[{url:f1,weight:'100 900',style:'normal'},{url:f1i,weight:'100 900',style:'italic'}]},
  {id:'manrope',name:'Manrope',group:'Sans-serif',family:"'EpiDesk Manrope'",faces:[{url:f2,weight:'100 900',style:'normal'}]},
  {id:'dm-sans',name:'DM Sans',group:'Sans-serif',family:"'EpiDesk DM Sans'",faces:[{url:f3,weight:'100 900',style:'normal'},{url:f3i,weight:'100 900',style:'italic'}]},
  {id:'plus-jakarta-sans',name:'Plus Jakarta Sans',group:'Sans-serif',family:"'EpiDesk Plus Jakarta Sans'",faces:[{url:f4,weight:'100 900',style:'normal'},{url:f4i,weight:'100 900',style:'italic'}]},
  {id:'outfit',name:'Outfit',group:'Sans-serif',family:"'EpiDesk Outfit'",faces:[{url:f5,weight:'100 900',style:'normal'}]},
  {id:'space-grotesk',name:'Space Grotesk',group:'Sans-serif',family:"'EpiDesk Space Grotesk'",faces:[{url:f6,weight:'100 900',style:'normal'}]},
  {id:'nunito',name:'Nunito',group:'Sans-serif',family:"'EpiDesk Nunito'",faces:[{url:f7,weight:'100 900',style:'normal'},{url:f7i,weight:'100 900',style:'italic'}]},
  {id:'montserrat',name:'Montserrat',group:'Sans-serif',family:"'EpiDesk Montserrat'",faces:[{url:f8,weight:'100 900',style:'normal'},{url:f8i,weight:'100 900',style:'italic'}]},
  {id:'work-sans',name:'Work Sans',group:'Sans-serif',family:"'EpiDesk Work Sans'",faces:[{url:f9,weight:'100 900',style:'normal'},{url:f9i,weight:'100 900',style:'italic'}]},
  {id:'rubik',name:'Rubik',group:'Sans-serif',family:"'EpiDesk Rubik'",faces:[{url:f10,weight:'100 900',style:'normal'},{url:f10i,weight:'100 900',style:'italic'}]},
  {id:'source-sans-3',name:'Source Sans 3',group:'Sans-serif',family:"'EpiDesk Source Sans 3'",faces:[{url:f11,weight:'100 900',style:'normal'},{url:f11i,weight:'100 900',style:'italic'}]},
  {id:'figtree',name:'Figtree',group:'Sans-serif',family:"'EpiDesk Figtree'",faces:[{url:f12,weight:'100 900',style:'normal'},{url:f12i,weight:'100 900',style:'italic'}]},
  {id:'lexend',name:'Lexend',group:'Lisibilité',family:"'EpiDesk Lexend'",faces:[{url:f13,weight:'100 900',style:'normal'}]},
  {id:'open-sans',name:'Open Sans',group:'Sans-serif',family:"'EpiDesk Open Sans'",faces:[{url:f14,weight:'100 900',style:'normal'},{url:f14i,weight:'100 900',style:'italic'}]},
  {id:'roboto',name:'Roboto',group:'Sans-serif',family:"'EpiDesk Roboto'",faces:[{url:f15,weight:'100 900',style:'normal'},{url:f15i,weight:'100 900',style:'italic'}]},
  {id:'onest',name:'Onest',group:'Sans-serif',family:"'EpiDesk Onest'",faces:[{url:f16,weight:'100 900',style:'normal'}]},
  {id:'sora',name:'Sora',group:'Sans-serif',family:"'EpiDesk Sora'",faces:[{url:f17,weight:'100 900',style:'normal'}]},
  {id:'urbanist',name:'Urbanist',group:'Sans-serif',family:"'EpiDesk Urbanist'",faces:[{url:f18,weight:'100 900',style:'normal'},{url:f18i,weight:'100 900',style:'italic'}]},
  {id:'public-sans',name:'Public Sans',group:'Sans-serif',family:"'EpiDesk Public Sans'",faces:[{url:f19,weight:'100 900',style:'normal'},{url:f19i,weight:'100 900',style:'italic'}]},
  {id:'lora',name:'Lora',group:'Serif',family:"'EpiDesk Lora'",faces:[{url:f20,weight:'100 900',style:'normal'},{url:f20i,weight:'100 900',style:'italic'}]},
  {id:'merriweather',name:'Merriweather',group:'Serif',family:"'EpiDesk Merriweather'",faces:[{url:f21,weight:'100 900',style:'normal'},{url:f21i,weight:'100 900',style:'italic'}]},
  {id:'playfair-display',name:'Playfair Display',group:'Serif',family:"'EpiDesk Playfair Display'",faces:[{url:f22,weight:'100 900',style:'normal'},{url:f22i,weight:'100 900',style:'italic'}]},
  {id:'jetbrains-mono',name:'JetBrains Mono',group:'Monospace',family:"'EpiDesk JetBrains Mono'",faces:[{url:f23,weight:'100 900',style:'normal'},{url:f23i,weight:'100 900',style:'italic'}]},
  {id:'fira-code',name:'Fira Code',group:'Monospace',family:"'EpiDesk Fira Code'",faces:[{url:f24,weight:'100 900',style:'normal'}]},
  {id:'atkinson',name:'Atkinson Hyperlegible',group:'Lisibilité',family:"'EpiDesk Atkinson'",faces:[{url:atkinson400,weight:'400',style:'normal'},{url:atkinson700,weight:'700',style:'normal'}]},
  {id:'opendyslexic',name:'OpenDyslexic',group:'Lisibilité',family:"'EpiDesk OpenDyslexic'",faces:[{url:dyslexic400,weight:'400',style:'normal'},{url:dyslexic700,weight:'700',style:'normal'}]},
  {id:'system',name:'Police du système',group:'Système',family:"system-ui,'Segoe UI',Ubuntu,sans-serif"},
  {id:'arial',name:'Arial',group:'Système',family:"Arial,'Liberation Sans',sans-serif"},
  {id:'verdana',name:'Verdana',group:'Système',family:"Verdana,'DejaVu Sans',sans-serif"},
  {id:'georgia',name:'Georgia',group:'Système',family:"Georgia,'DejaVu Serif',serif"},
  {id:'consolas',name:'Consolas',group:'Système',family:"Consolas,'Cascadia Mono','DejaVu Sans Mono',monospace"},
];
const loaded=new Map<string,Promise<void>>();
export const fontFamily=(id:string)=>fontChoices.find(font=>font.id===id)?.family||"'Poppins'";
export function loadFont(id:string):Promise<void>{
  const font=fontChoices.find(item=>item.id===id);if(!font?.faces)return Promise.resolve();
  const existing=loaded.get(id);if(existing)return existing;
  const name=font.family.replace(/'/g,'');
  const task=Promise.all(font.faces.map(face=>new FontFace(name,`url(${face.url}) format('woff2')`,{weight:face.weight,style:face.style,display:'swap'}).load().then(item=>{document.fonts.add(item);}))).then(()=>undefined).catch(()=>{loaded.delete(id);});
  loaded.set(id,task);return task;
}
