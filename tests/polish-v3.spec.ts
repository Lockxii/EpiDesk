import {test,expect,type Locator,type Page} from '@playwright/test';
import {initialWorkspace} from '../src/model';

async function boot(page:Page,theme:'dark'|'light'){
  const data=initialWorkspace();data.settings.theme=theme;
  await page.addInitScript(value=>localStorage.setItem('epidesk-workspace',JSON.stringify(value)),data);
  await page.goto('/');
}
async function insideViewport(page:Page,locator:Locator){
  const box=await locator.boundingBox();expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x+box!.width).toBeLessThanOrEqual(page.viewportSize()!.width+1);
  expect(box!.y+box!.height).toBeLessThanOrEqual(page.viewportSize()!.height+1);
}
async function notCovered(locator:Locator){
  expect(await locator.evaluate(el=>{const r=el.getBoundingClientRect();const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return hit===el||!!hit&&el.contains(hit);})).toBe(true);
}

for(const theme of ['dark','light'] as const){
  test(`project form and top-layer popups fit 1024px in ${theme}`,async({page})=>{
    await boot(page,theme);await page.getByRole('button',{name:'Projets',exact:true}).click();
    await page.getByRole('button',{name:'Nouveau projet',exact:true}).first().click();
    const dialog=page.getByRole('dialog',{name:'Nouveau projet',exact:true});
    await dialog.getByLabel('Nom',{exact:true}).fill('Les bases du C');
    await expect(dialog.locator('.project-live-preview img')).toHaveAttribute('alt','C');
    await expect.poll(()=>dialog.locator('.project-live-preview img').evaluate(el=>(el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await insideViewport(page,dialog);
    const submit=dialog.getByRole('button',{name:'Créer le projet',exact:true});
    await submit.scrollIntoViewIfNeeded();await insideViewport(page,submit);await notCovered(submit);
    await page.screenshot({path:`../qa-polish-v3/project-${theme}.png`,animations:'disabled'});
    await dialog.locator('summary').click();await submit.scrollIntoViewIfNeeded();await insideViewport(page,submit);await notCovered(submit);
    await page.setViewportSize({width:1024,height:500});
    await dialog.getByRole('combobox',{name:'État',exact:true}).click();
    const options=page.getByRole('listbox');await insideViewport(page,options);await notCovered(options.getByRole('option',{name:'Terminé',exact:true}));
    await page.screenshot({path:`../qa-polish-v3/project-state-${theme}.png`,animations:'disabled'});
    await options.getByRole('option',{name:'En cours',exact:true}).click();
    await dialog.getByRole('button',{name:'Échéance',exact:true}).click();
    const calendar=page.locator('.date-picker-popover:popover-open');await insideViewport(page,calendar);await notCovered(calendar.getByRole('button',{name:'Aujourd’hui',exact:true}));
    await page.screenshot({path:`../qa-polish-v3/project-date-${theme}.png`,animations:'disabled'});
    await calendar.getByRole('button',{name:'Aujourd’hui',exact:true}).click();
    await submit.scrollIntoViewIfNeeded();await insideViewport(page,submit);await submit.click();
    await expect(dialog).toHaveCount(0);await expect(page.locator('.project-card')).toContainText('Les bases du C');
  });
  test(`settings general and board stay readable in ${theme}`,async({page})=>{
    await boot(page,theme);await page.getByRole('button',{name:'Paramètres',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Apparence',exact:true})).toBeVisible();
    await page.screenshot({path:`../qa-polish-v3/settings-general-${theme}.png`,animations:'disabled'});
    await page.getByRole('tab',{name:/^Données/}).click();const importButton=page.getByRole('button',{name:'Importer',exact:true});await importButton.scrollIntoViewIfNeeded();await insideViewport(page,importButton);await notCovered(importButton);
    await page.getByRole('tab',{name:/^Tickets/}).click();
    await expect(page.getByRole('tabpanel',{name:'Statuts',exact:true})).toBeVisible();
    await page.screenshot({path:`../qa-polish-v3/settings-board-${theme}.png`,animations:'disabled'});
    await page.getByRole('tab',{name:'Priorités',exact:true}).click();
    await page.getByRole('button',{name:'Ajouter une priorité',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'Nouvelle priorité',exact:true});
    await dialog.getByLabel('Nom',{exact:true}).fill('À vérifier');
    const confirm=dialog.getByRole('button',{name:'Enregistrer',exact:true});await insideViewport(page,confirm);await notCovered(confirm);
    await page.screenshot({path:`../qa-polish-v3/settings-priority-${theme}.png`,animations:'disabled'});
    await dialog.getByRole('button',{name:'Annuler',exact:true}).click();
    await page.getByRole('tab',{name:'Couleurs',exact:true}).click();await expect(page.getByRole('textbox',{name:'Code couleur',exact:true})).toBeVisible();
    expect(await page.locator('.main-content').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  });
}

test('reduced motion disables page and modal animation',async({page})=>{
  await boot(page,'dark');await page.getByRole('button',{name:'Paramètres',exact:true}).click();
  await page.getByRole('switch',{name:'Animations réduites',exact:true}).check();
  await expect(page.locator('html')).toHaveAttribute('data-motion','reduce');
  await page.getByRole('button',{name:'Projets',exact:true}).click();await page.getByRole('button',{name:'Nouveau projet',exact:true}).first().click();
  const dialog=page.getByRole('dialog',{name:'Nouveau projet',exact:true});
  expect(await dialog.evaluate(el=>getComputedStyle(el).animationName)).toBe('none');
  await dialog.getByRole('button',{name:'Annuler',exact:true}).click();await expect(page.locator('.modal-exit-snapshot')).toHaveCount(0);
  expect(await page.locator('.main-content').evaluate(el=>el.getAnimations().length)).toBe(0);
});
