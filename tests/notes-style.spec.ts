import {test,expect} from '@playwright/test';
import type {Page} from '@playwright/test';
import {initialWorkspace,now} from '../src/model';

const saved=(page:Page)=>page.evaluate(()=>JSON.parse(localStorage.getItem('epidesk-workspace')||'{}').notes?.[0]?.body||'');
async function open(page:Page,edit:(data:ReturnType<typeof initialWorkspace>)=>void=()=>undefined){
  const data=initialWorkspace();data.notes=[{id:'note-a',title:'Cours',body:'<p>Un mot rouge et un mot surligné.</p>',format:'html',pinned:false,updatedAt:now(),tags:[]}];edit(data);
  await page.addInitScript(value=>{if(!sessionStorage.getItem('seeded')){localStorage.setItem('epidesk-workspace',JSON.stringify(value));sessionStorage.setItem('seeded','1');}},data);
  await page.goto('/');await page.getByRole('navigation',{name:'Navigation principale'}).getByRole('button',{name:'Notes',exact:true}).click();
  return page.getByRole('textbox',{name:'Contenu de la note'});
}
// Selects the characters [start, end) of the note's text.
const select=(page:Page,start:number,end:number)=>page.getByRole('textbox',{name:'Contenu de la note'}).evaluate((root,[start,end])=>{root.focus();const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),range=document.createRange();let at=0,node,begun=false;
  while((node=walker.nextNode() as Text|null)){const next=at+node.length;if(!begun&&start<=next){range.setStart(node,start-at);begun=true;}if(begun&&end<=next){range.setEnd(node,end-at);break;}at=next;}const s=getSelection()!;s.removeAllRanges();s.addRange(range);},[start,end]);

// Like Agents: no margins and no 1500 px cap, whatever the density, up to the user's 2160 px window.
for(const [density,width] of [['compact',1100],['normal',1400],['comfortable',1720],['comfortable',2160]] as const)test(`the Notes page fills the whole content area (${density}, ${width} px)`,async({page})=>{
  await page.setViewportSize({width,height:900});await open(page,data=>{data.settings.density=density;data.settings.radius='round';});
  await expect(page.locator('html')).toHaveAttribute('data-density',density);
  // The page fills its panel (only the panel's own 1 px line around), and the panel goes from the menu to 10 px before the window's edges.
  await expect.poll(async()=>{const panel=(await page.locator('.content-panel').boundingBox())!,layout=(await page.locator('.notes-v3-layout').boundingBox())!;return [Math.round(layout.x-panel.x),Math.round(layout.y-panel.y),Math.round(panel.x+panel.width-layout.x-layout.width),Math.round(panel.y+panel.height-layout.y-layout.height)];}).toEqual([1,1,1,1]);
  await expect.poll(async()=>{const side=(await page.locator('.sidebar').boundingBox())!,panel=(await page.locator('.content-panel').boundingBox())!;return [Math.round(panel.x-side.x-side.width),Math.round(panel.x+panel.width),Math.round(panel.y+panel.height)];}).toEqual([0,width-10,890]);
  await expect(page.getByRole('button',{name:'Nouvelle note',exact:true})).toBeVisible();
  // The text column keeps its readable width and the title lines up with it.
  const [title,body]=await Promise.all([page.getByLabel('Titre de la note').boundingBox(),page.getByRole('textbox',{name:'Contenu de la note'}).boundingBox()]);
  expect(body!.width).toBeLessThanOrEqual(881);expect(Math.round(title!.x)).toBe(Math.round(body!.x));
});

test('the title, the text and the search field show no focus rectangle; toolbar buttons keep theirs',async({page})=>{
  await open(page);
  for(const field of [page.getByLabel('Titre de la note'),page.getByRole('textbox',{name:'Contenu de la note'}),page.getByLabel('Rechercher dans les notes')]){await field.focus();expect(await field.evaluate(el=>getComputedStyle(el).outlineStyle)).toBe('none');}
  await page.getByLabel('Titre de la note').focus();await page.keyboard.press('Shift+Tab');
  const bold=page.getByRole('button',{name:'Gras',exact:true});await bold.focus();await page.keyboard.press('Tab');await page.keyboard.press('Shift+Tab');
  expect(await bold.evaluate(el=>getComputedStyle(el).outlineStyle)).not.toBe('none');
});

test('text colour and highlight apply to the selection, survive a reload, undo and can be removed',async({page})=>{
  const body=await open(page);
  await select(page,3,12);// "mot rouge"
  await page.getByRole('button',{name:'Couleur du texte',exact:true}).click();
  await page.getByRole('dialog',{name:'Couleur du texte'}).getByRole('button',{name:'Rouge',exact:true}).click();
  await expect(page.getByRole('dialog',{name:'Couleur du texte'})).toHaveCount(0);
  // The selection is still there: the same words get a highlight too.
  expect(await page.evaluate(()=>getSelection()!.toString())).toBe('mot rouge');
  await page.getByRole('button',{name:'Surlignage',exact:true}).click();
  await page.getByRole('dialog',{name:'Surlignage'}).getByRole('button',{name:'Bleu',exact:true}).click();
  await expect.poll(()=>saved(page)).toMatch(/background-color: rgba\(96, 165, 250, 0\.42\)/);
  expect(await saved(page)).toMatch(/color: rgb\(229, 72, 77\)/);
  // The toolbar reflects the caret.
  await select(page,5,6);await page.getByRole('button',{name:'Couleur du texte',exact:true}).click();
  await expect(page.getByRole('dialog',{name:'Couleur du texte'}).getByRole('button',{name:'Rouge',exact:true})).toHaveAttribute('aria-pressed','true');await page.keyboard.press('Escape');
  await expect(page.getByRole('button',{name:'Surligner',exact:true})).toHaveAttribute('aria-pressed','true');
  // Undo removes the last change only (the highlight).
  await page.getByRole('button',{name:'Annuler la modification',exact:true}).click();
  await expect.poll(()=>saved(page)).not.toMatch(/background-color/);expect(await saved(page)).toMatch(/color: rgb\(229, 72, 77\)/);
  await page.getByRole('button',{name:'Rétablir',exact:true}).click();await expect.poll(()=>saved(page)).toMatch(/background-color/);
  await page.reload();await page.getByRole('navigation',{name:'Navigation principale'}).getByRole('button',{name:'Notes',exact:true}).click();
  await expect(body.locator('span').filter({hasText:'mot rouge'}).first()).toBeVisible();
  expect(await body.evaluate(root=>{const el=[...root.querySelectorAll<HTMLElement>('span')].find(span=>span.textContent==='mot rouge'||span.textContent==='rouge');let color='',bg='';for(let at:HTMLElement|null=el!;at&&at!==root;at=at.parentElement){color||=at.style.color;bg||=at.style.backgroundColor;}return [color,bg];})).toEqual(['rgb(229, 72, 77)','rgba(96, 165, 250, 0.42)']);
  // Remove the colour on one word, then the highlight, then everything with "Effacer la mise en forme".
  await select(page,7,12);await page.getByRole('button',{name:'Couleur du texte',exact:true}).click();await page.getByRole('dialog',{name:'Couleur du texte'}).getByRole('button',{name:'Par défaut',exact:true}).click();
  await expect.poll(()=>body.evaluate(root=>root.textContent)).toContain('Un mot rouge');
  await select(page,3,12);await page.getByRole('button',{name:'Surlignage',exact:true}).click();await page.getByRole('dialog',{name:'Surlignage'}).getByRole('button',{name:'Aucun',exact:true}).click();
  await expect.poll(()=>saved(page)).not.toMatch(/background-color/);const kept=await saved(page);expect(kept).toMatch(/color: rgb\(229, 72, 77\);?">mot <\/span>/);expect(kept).not.toMatch(/inherit|transparent/);
  await select(page,0,12);await page.getByRole('button',{name:'Effacer la mise en forme',exact:true}).click();
  await expect.poll(()=>saved(page)).toBe('<p>Un mot rouge et un mot surligné.</p>');
});

test('the quick highlight uses the last colour picked and toggles off',async({page})=>{
  await open(page);await select(page,19,31);// "mot surligné"
  await page.getByRole('button',{name:'Surligner',exact:true}).click();await expect.poll(()=>saved(page)).toMatch(/rgba\(250, 204, 21, 0\.42\)/);
  await page.getByRole('button',{name:'Surligner',exact:true}).click();await expect.poll(()=>saved(page)).not.toMatch(/background-color/);
  await page.getByRole('button',{name:'Surlignage',exact:true}).click();await page.getByRole('dialog',{name:'Surlignage'}).getByRole('button',{name:'Vert',exact:true}).click();
  await page.getByRole('button',{name:'Surligner',exact:true}).click();await expect.poll(()=>saved(page)).not.toMatch(/background-color/);
  await page.getByRole('button',{name:'Surligner',exact:true}).click();await expect.poll(()=>saved(page)).toMatch(/rgba\(74, 222, 128, 0\.4\)/);
});

test('the palette works from the keyboard',async({page})=>{
  await open(page);await select(page,3,6);
  const trigger=page.getByRole('button',{name:'Couleur du texte',exact:true});await trigger.focus();await page.keyboard.press('Enter');
  const dialog=page.getByRole('dialog',{name:'Couleur du texte'});await expect(dialog.getByRole('button',{name:'Rouge',exact:true})).toBeFocused();
  await page.keyboard.press('ArrowRight');await expect(dialog.getByRole('button',{name:'Orange',exact:true})).toBeFocused();
  await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);await expect(trigger).toBeFocused();
  await page.keyboard.press('Enter');await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');// Bleu
  await expect.poll(()=>saved(page)).toMatch(/color: rgb\(59, 111, 245\)/);
});

// On the built app, where the sources are not served, the same rules are checked through the editor itself.
test('a note opened in the editor only keeps text colours and highlights',async({page})=>{
  const editor=await open(page,data=>{data.notes[0].body='<p><span style="color:#e5484d;font-size:40px;position:fixed">rouge</span></p><p><font color="#2f9e44" face="Unknown Face">vert</font></p><p style="color:#e5484d;background:#000">bloc</p><p><span style="color:var(--x);background:url(https://not-trusted.example/a.png)">a</span><span style="background-image:url(x);color:expression(alert(1))">b</span><span style="color:red">c</span><mark style="background-color:url(x)">d</mark></p><p><span style="color: rgb(59, 111, 245); background-color: rgba(96, 165, 250, 0.42);">bleu</span></p>';});
  await expect(editor).toContainText('bleu');
  expect(await editor.evaluate(node=>node.innerHTML)).toBe('<p><span style="color: rgb(229, 72, 77);">rouge</span></p><p><span style="color: rgb(47, 158, 68);">vert</span></p><p>bloc</p><p>abc<mark>d</mark></p><p><span style="color: rgb(59, 111, 245); background-color: rgba(96, 165, 250, 0.42);">bleu</span></p>');
  // The list reads the note as plain text.
  await expect(page.locator('.notes-v3-sidebar')).toContainText('rouge vert bloc abcd bleu');
});
test('the sanitizer keeps text colour and highlight only, and readers see plain text',async({page})=>{
  await page.goto('/');
  // The module itself is only reachable on the development server.
  test.skip(!await page.evaluate(()=>import('/src/rich-note.ts').then(()=>true,()=>false)),'sources are only served by the development server');
  const result=await page.evaluate(async()=>{const {cleanNoteHtml,noteText,noteMarkdown}=await import('/src/rich-note.ts');return {
    span:cleanNoteHtml('<p><span style="color:#e5484d;font-size:40px;position:fixed">rouge</span></p>'),
    both:cleanNoteHtml('<p><span style="color: rgb(59, 111, 245); background-color: rgba(96, 165, 250, 0.42);">bleu</span></p>'),
    font:cleanNoteHtml('<p><font color="#2f9e44" face="Unknown Face">vert</font></p>'),
    bold:cleanNoteHtml('<p><b style="color: rgb(59, 111, 245); background-color: rgba(96, 165, 250, 0.42); border: 1px solid red">gras</b></p>'),
    block:cleanNoteHtml('<p style="color:#e5484d;background:#000">bloc</p><h2 style="color:#e5484d">titre</h2>'),
    unsafe:cleanNoteHtml('<p><span style="color:var(--x);background:url(https://not-trusted.example/a.png)">a</span><span style="background-image:url(x);color:expression(alert(1))">b</span><span style="color:red">c</span><mark style="background-color:url(x)">d</mark></p>'),
    named:cleanNoteHtml('<p><span style="background-color: yellow">legacy</span> <span style="background-color: rgb(255, 224, 138)">old</span></p>'),
    transient:cleanNoteHtml('<p><span style="color: inherit;">x</span><span style="background-color: transparent;">y</span></p>'),
    mark:cleanNoteHtml('<p><mark>m</mark></p>'),
    text:noteText('<p>Un <span style="color: rgb(229, 72, 77);">mot</span> <span style="background-color: rgba(96, 165, 250, 0.42);">clé</span>.</p>','html'),
    md:noteMarkdown('<p>Un <span style="color: rgb(229, 72, 77);">mot</span> <b style="color: rgb(229, 72, 77);">clé</b>.</p>'),
  };});
  expect(result.span).toBe('<p><span style="color: rgb(229, 72, 77);">rouge</span></p>');
  expect(result.both).toBe('<p><span style="color: rgb(59, 111, 245); background-color: rgba(96, 165, 250, 0.42);">bleu</span></p>');
  expect(result.font).toBe('<p><span style="color: rgb(47, 158, 68);">vert</span></p>');
  expect(result.bold).toBe('<p><b style="color: rgb(59, 111, 245); background-color: rgba(96, 165, 250, 0.42);">gras</b></p>');
  expect(result.block).toBe('<p>bloc</p><h2>titre</h2>');
  expect(result.unsafe).toBe('<p>abc<mark>d</mark></p>');
  expect(result.named).toBe('<p><mark>legacy</mark> <mark>old</mark></p>');
  expect(result.transient).toBe('<p>xy</p>');
  expect(result.mark).toBe('<p><mark>m</mark></p>');
  expect(result.text.replace(/\s+/g,' ').trim()).toBe('Un mot clé.');
  expect(result.md).toBe('Un mot **clé**.\n');
});


test('custom text and highlight colours preserve the selection and survive saving',async({page})=>{
  await open(page);await select(page,3,12);
  await page.getByRole('button',{name:'Couleur du texte',exact:true}).click();
  await page.getByRole('button',{name:'Texte personnalisé',exact:true}).click();
  const custom=page.getByRole('dialog',{name:'Texte personnalisé',exact:true});
  await custom.getByLabel('Code hexadécimal').fill('#12ab78');await custom.getByRole('button',{name:'Appliquer',exact:true}).click();
  await expect.poll(()=>saved(page)).toContain('rgb(18, 171, 120)');
  await select(page,3,12);await page.getByRole('button',{name:'Surlignage',exact:true}).click();
  await page.getByLabel('Intensité du surlignage').fill('65');
  await page.getByRole('button',{name:'Surlignage personnalisé',exact:true}).click();
  const highlight=page.getByRole('dialog',{name:'Surlignage personnalisé',exact:true});
  await highlight.getByLabel('Code hexadécimal').fill('#b654e2');await highlight.getByRole('button',{name:'Appliquer',exact:true}).click();
  await expect.poll(()=>saved(page)).toContain('rgba(182, 84, 226, 0.65)');
  expect(await saved(page)).toContain('rgb(18, 171, 120)');
  await page.reload();await page.getByRole('navigation',{name:'Navigation principale'}).getByRole('button',{name:'Notes',exact:true}).click();
  expect(await saved(page)).toContain('rgba(182, 84, 226, 0.65)');
});

test('note tasks can be added and checked by mouse and keyboard without persisting controls',async({page})=>{
  const body=await open(page,data=>{data.notes[0].body='<p>Relire les cours</p>';});
  await body.click();await page.getByRole('button',{name:'Liste de tâches',exact:true}).click();
  const task=body.getByRole('checkbox',{name:'Tâche : Relire les cours'});
  await expect(task).toHaveAttribute('aria-checked','false');await task.click();
  await expect(task).toHaveAttribute('aria-checked','true');await expect.poll(()=>saved(page)).toContain('data-checked="true"');
  expect(await saved(page)).not.toContain('<button');
  await task.focus();await page.keyboard.press('Space');await expect(task).toHaveAttribute('aria-checked','false');
  await expect.poll(()=>saved(page)).not.toContain('data-checked');
  await task.focus();await page.keyboard.press('Enter');await expect.poll(()=>saved(page)).toContain('data-checked="true"');
  await page.reload();await page.getByRole('navigation',{name:'Navigation principale'}).getByRole('button',{name:'Notes',exact:true}).click();
  await expect(body.getByRole('checkbox',{name:'Tâche : Relire les cours'})).toHaveAttribute('aria-checked','true');
  await body.click();await page.keyboard.press('Control+End');await page.keyboard.press('Enter');await page.keyboard.type('Tester le programme');
  await expect(body.getByRole('checkbox',{name:'Tâche : Tester le programme'})).toHaveAttribute('aria-checked','false');
  await page.keyboard.press('Control+Enter');await expect(body.getByRole('checkbox',{name:'Tâche : Tester le programme'})).toHaveAttribute('aria-checked','true');
});

test('Notes and Agents sidebars resize with the keyboard and pointer and keep independent widths',async({page})=>{
  await open(page,data=>{data.agents.push({id:'local',name:'Bonsai',provider:'local',endpoint:'http://127.0.0.1',model:'test',system:'',color:'#ffffff',connection:'api',thinking:false,folders:[],autoWrite:false});});
  const notes=page.getByRole('separator',{name:'Largeur de la liste des notes'});
  await notes.focus();await page.keyboard.press('ArrowRight');await expect(notes).toHaveAttribute('aria-valuenow','270');
  const rect=(await notes.boundingBox())!;await page.mouse.move(rect.x+5,rect.y+100);await page.mouse.down();await page.mouse.move(rect.x+75,rect.y+100);await page.mouse.up();
  await expect(notes).toHaveAttribute('aria-valuenow','340');
  expect(Math.round((await page.locator('.notes-v3-sidebar').boundingBox())!.width)).toBe(340);
  await page.getByRole('navigation',{name:'Outils'}).getByRole('button',{name:'Agents',exact:true}).click();
  const agents=page.getByRole('separator',{name:'Largeur de la liste des conversations'});await agents.focus();await page.keyboard.press('Shift+ArrowRight');
  await expect(agents).toHaveAttribute('aria-valuenow','270');
  await page.reload();await page.getByRole('navigation',{name:'Outils'}).getByRole('button',{name:'Agents',exact:true}).click();await expect(agents).toHaveAttribute('aria-valuenow','270');
  await page.getByRole('navigation',{name:'Navigation principale'}).getByRole('button',{name:'Notes',exact:true}).click();await expect(notes).toHaveAttribute('aria-valuenow','340');
});
