import {test,expect,type Page} from '@playwright/test';
import {initialWorkspace} from '../src/model';

async function palette(page:Page,name:string,color:string,trigger=name){
  await page.getByRole('button',{name:trigger,exact:true}).click();
  const popup=page.locator('.color-popup');
  await expect(popup).toHaveAttribute('aria-label',name);
  await expect(popup.locator('.color-popup-head')).toContainText(name);
  await expect(page.locator('input[type=color]')).toHaveCount(0);
  const box=await popup.boundingBox();expect(box).not.toBeNull();expect(box!.x).toBeGreaterThanOrEqual(0);expect(box!.y).toBeGreaterThanOrEqual(0);expect(box!.x+box!.width).toBeLessThanOrEqual(1024);expect(box!.y+box!.height).toBeLessThanOrEqual(700);
  await popup.getByRole('textbox',{name:'Code hexadécimal'}).fill(color);
  await popup.getByRole('button',{name:'Appliquer',exact:true}).click();
  await expect(popup).toHaveCount(0);
}

for(const theme of ['dark','light'] as const)test(`custom palette integrates project, settings and agenda in ${theme}`,async({page})=>{
  await page.setViewportSize({width:1024,height:700});
  const data=initialWorkspace();data.settings.theme=theme;
  await page.addInitScript(value=>{if(!localStorage.getItem('epidesk-workspace'))localStorage.setItem('epidesk-workspace',JSON.stringify(value));},data);
  await page.goto('/');
  await page.getByRole('button',{name:'Projets',exact:true}).click();
  await page.getByRole('button',{name:'Nouveau projet',exact:true}).first().click();
  let dialog=page.getByRole('dialog',{name:'Nouveau projet',exact:true});
  await dialog.getByLabel('Nom',{exact:true}).fill('C palette');
  await palette(page,'Couleur personnalisée','#123456');
  await page.screenshot({path:`../qa-palette/project-${theme}.png`,animations:'disabled'});
  await dialog.getByRole('button',{name:'Créer le projet',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('epidesk-workspace')||'{}').projects?.[0]?.color)).toBe('#123456');

  await page.getByRole('button',{name:'Paramètres',exact:true}).click();
  await page.getByRole('tab',{name:/^Tickets/}).click();
  await page.getByRole('tab',{name:'Couleurs',exact:true}).click();
  await palette(page,'Nouvelle couleur','#456789');
  await expect(page.getByRole('textbox',{name:'Code couleur',exact:true})).toHaveValue('#456789');
  await page.getByRole('button',{name:'Ajouter',exact:true}).click();
  await expect(page.getByRole('button',{name:'Retirer la couleur #456789',exact:true})).toBeVisible();
  await page.getByRole('tab',{name:'Priorités',exact:true}).click();
  await page.getByRole('button',{name:'Ajouter une priorité',exact:true}).click();
  dialog=page.getByRole('dialog',{name:'Nouvelle priorité',exact:true});
  await dialog.getByLabel('Nom',{exact:true}).fill('Palette test');
  await dialog.getByRole('button',{name:'Couleur',exact:true}).click();
  await expect(page.locator('.color-popup .color-popup-head')).toContainText('Couleur personnalisée');
  await page.locator('.color-popup').getByRole('button',{name:'Couleur #456789',exact:true}).click();
  await dialog.getByRole('button',{name:'Enregistrer',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('epidesk-workspace')||'{}').board?.priorities?.find((p:{name:string})=>p.name==='Palette test')?.color)).toBe('#456789');

  await page.getByRole('button',{name:'Agenda',exact:true}).click();
  await page.getByRole('button',{name:'Nouvel événement',exact:true}).click();
  dialog=page.getByRole('dialog',{name:'Nouvel événement',exact:true});
  await dialog.getByLabel('Événement',{exact:true}).fill('Palette agenda');
  await palette(page,'Couleur personnalisée de l’événement','#654321');
  await page.getByRole('button',{name:'Couleur personnalisée de l’événement',exact:true}).click();
  await expect(page.locator('.color-popup').getByRole('button',{name:'Couleur #456789',exact:true})).toBeVisible();
  await page.screenshot({path:`../qa-palette/agenda-palette-${theme}.png`,animations:'disabled'});
  await page.locator('.color-popup').getByRole('button',{name:'Sans couleur',exact:true}).click();
  await dialog.getByRole('button',{name:'Enregistrer',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('epidesk-workspace')||'{}').events?.find((event:{title:string})=>event.title==='Palette agenda')?.color)).toBe('');
});
