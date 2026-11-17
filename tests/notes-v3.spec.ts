import {test,expect} from '@playwright/test';
import {initialWorkspace,now,uid} from '../src/model';
test('rich notes retain formatting and compressed pasted images after reload',async({page})=>{
  await page.goto('/');await page.getByRole('navigation').getByRole('button',{name:'Notes',exact:true}).click();
  await page.getByRole('button',{name:'Nouvelle note',exact:true}).click();await page.getByLabel('Titre de la note').fill('Cours enrichi');
  const body=page.getByRole('textbox',{name:'Contenu de la note'});await body.fill('Une idée importante');await body.press('Control+a');
  for(const name of ['Gras','Italique','Souligner','Surligner','Titre 2'])await page.getByRole('button',{name,exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('epidesk-workspace')||'{}').notes?.[0]?.body||'')).toMatch(/<h2>/);
  const html=await page.evaluate(()=>JSON.parse(localStorage.getItem('epidesk-workspace')!).notes[0].body);expect(html).toMatch(/<(b|strong)>/);expect(html).toMatch(/<(i|em)>/);expect(html).toMatch(/<u[ >]/);expect(html).toMatch(/background-color: rgba\(250, 204, 21, 0\.42\)/);
  await body.press('ArrowRight');await body.press('End');await body.press('Enter');
  await body.evaluate(element=>{const canvas=document.createElement('canvas');canvas.width=1800;canvas.height=1000;const ctx=canvas.getContext('2d')!;ctx.fillStyle='#013afb';ctx.fillRect(0,0,1800,1000);const bytes=Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]),x=>x.charCodeAt(0));const dt=new DataTransfer();dt.items.add(new File([bytes],'cours.png',{type:'image/png'}));element.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));});
  await expect(body.locator('img')).toHaveCount(1);await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('epidesk-workspace')!).notes[0].body.includes('data:image/webp'))).toBeTruthy();
  const image=await body.locator('img').evaluate((img:HTMLImageElement)=>({width:img.naturalWidth,bytes:img.src.length}));expect(image.width).toBeLessThanOrEqual(1400);expect(image.bytes).toBeLessThan(680000);
  await page.reload();await page.getByRole('navigation').getByRole('button',{name:'Notes',exact:true}).click();await expect(body.locator('img')).toHaveCount(1);await expect(body.locator('h2')).toContainText('Une idée importante');await expect(page.getByLabel('Titre de la note')).toHaveValue('Cours enrichi');
  await page.screenshot({path:'../qa-v3/notes-rich.png',animations:'disabled'});
});
test('pasted HTML is inert and old plain text notes stay literal',async({page})=>{
  const data=initialWorkspace();data.notes.push({id:uid(),title:'Ancienne note',body:'<b>littéral</b>\n<script>window.noteAttack=1</script>',pinned:false,updatedAt:now(),format:'plain'});
  await page.addInitScript(value=>localStorage.setItem('epidesk-workspace',JSON.stringify(value)),data);const remote:string[]=[];page.on('request',r=>{if(r.url().includes('not-trusted.example'))remote.push(r.url());});
  await page.goto('/');await page.getByRole('navigation').getByRole('button',{name:'Notes',exact:true}).click();const body=page.getByRole('textbox',{name:'Contenu de la note'});await expect(body).toContainText('<b>littéral</b>');await expect(body.locator('script,b')).toHaveCount(0);
  await body.fill('');await body.evaluate(element=>{const dt=new DataTransfer();dt.setData('text/html','<h2 onclick="window.noteAttack=1">Titre sûr</h2><script>window.noteAttack=1</script><img src="https://not-trusted.example/private.png" onerror="window.noteAttack=1"><svg onload="window.noteAttack=1"></svg><iframe src="https://not-trusted.example/"></iframe><b>Texte</b>');element.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));});
  await expect(body.locator('h2')).toHaveText('Titre sûr');await expect(body.locator('script,img,svg,iframe,[onclick],[onerror]')).toHaveCount(0);expect(await page.evaluate(()=>('noteAttack' in window))).toBeFalsy();expect(remote).toEqual([]);
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('epidesk-workspace')!).notes[0].format)).toBe('html');
});
test('pending edits flush before a native close without waiting for the debounce',async({page})=>{
  await page.clock.install();await page.clock.pauseAt(new Date(Date.now()+1000));await page.goto('/');await page.getByRole('navigation').getByRole('button',{name:'Notes',exact:true}).click();await page.getByRole('button',{name:'Nouvelle note',exact:true}).click();await page.getByRole('textbox',{name:'Contenu de la note'}).fill('Dernière modification');await expect(page.locator('.note-v3-status')).toContainText('Enregistrement');await page.evaluate(()=>window.dispatchEvent(new Event('epidesk:flush-editors')));await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('epidesk-workspace')||'{}').notes?.[0]?.body)).toContain('Dernière modification');await expect(page.locator('.note-v3-status')).toContainText('Enregistré');
});
