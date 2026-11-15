const technologies=[
  {id:'cpp',name:'C++',color:'#659ad2',pattern:/(?:^|[^a-z0-9])(?:c\+\+|cpp|cxx)(?=$|[^a-z0-9])/i},
  {id:'csharp',name:'C#',color:'#b077df',pattern:/(?:^|[^a-z0-9])(?:c#|csharp|c-sharp)(?=$|[^a-z0-9])/i},
  {id:'typescript',name:'TypeScript',color:'#4b9ad4',pattern:/\b(?:typescript|tsx|ts)\b/i},
  {id:'javascript',name:'JavaScript',color:'#e6ce56',pattern:/\b(?:javascript|jsx|js)\b/i},
  {id:'python',name:'Python',color:'#5c9bd2',pattern:/\b(?:python|py|django|flask)\b/i},
  {id:'react',name:'React',color:'#69cce5',pattern:/\b(?:react|next\.?js|nextjs)\b/i},
  {id:'rust',name:'Rust',color:'#dd986d',pattern:/\b(?:rust|cargo|tauri)\b/i},
  {id:'java',name:'Java',color:'#e79254',pattern:/\b(?:java|spring)\b/i},
  {id:'c',name:'C',color:'#8baceb',pattern:/(?:^|[^a-z0-9])c(?=$|[^a-z0-9+#’'])/i},
  {id:'linux',name:'Linux',color:'#e7c769',pattern:/\b(?:linux|kubuntu|ubuntu|debian|bash)\b/i},
  {id:'html5',name:'HTML',color:'#ef906a',pattern:/\b(?:html5?|portfolio|web)\b/i},
  {id:'docker',name:'Docker',color:'#57b3ed',pattern:/\b(?:docker|containers?)\b/i},
];
export function detectProjectTech(name:string,tags:string[]=[]){return technologies.find(t=>t.pattern.test(name))||technologies.find(t=>tags.some(tag=>t.pattern.test(tag)))||null;}
