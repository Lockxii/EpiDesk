import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { initialWorkspace, localDate } from '../src/model';
import type { Workspace } from '../src/model';

async function open(page:Page, setup:(data:Workspace)=>void){
  const data=initialWorkspace();setup(data);
  await page.addInitScript(data=>{if(!localStorage.getItem('epidesk-workspace'))localStorage.setItem('epidesk-workspace',JSON.stringify(data));},data);
  await page.goto('/');
  await expect(page.getByRole('navigation',{name:'Outils'})).toBeVisible();
}
const day=(offset:number)=>{const date=new Date();date.setDate(date.getDate()+offset);return localDate(date);};
const saved=(page:Page)=>page.evaluate(()=>JSON.parse(localStorage.getItem('epidesk-workspace')||'{}') as Workspace);

test('desktop focus tracks foreground switches live, batches writes and stops on pause',async({page})=>{
  await page.clock.install();
  await page.addInitScript(()=>{
    let count=0;
    Object.assign(window,{isTauri:true,__TAURI_INTERNALS__:{
      metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},
      transformCallback:()=>1,
      invoke:async(command:string,args:{data?:string}={})=>{
        if(command==='load_workspace')return null;
        if(command==='save_workspace'&&args.data){localStorage.setItem('epidesk-workspace',args.data);return;}
        if(command==='activity_capability')return {available:true,reason:''};
        if(command==='wait_activity_poll')return new Promise(resolve=>setTimeout(resolve,3000));
        if(command==='sample_activity'){
          localStorage.setItem('sample-count',String(++count));
          return {app:count===1?'Éditeur':'Terminal',idle_seconds:0};
        }
        if(command==='app_icons')return {};
      }
    }});
  });
  await page.goto('/');
  await page.getByRole('navigation',{name:'Outils'}).getByRole('button',{name:'Focus',exact:true}).click();
  const panel=page.locator('.focus-activity');
  await expect(panel.getByRole('switch')).toBeChecked();
  await page.clock.runFor(500);
  expect(await page.evaluate(()=>localStorage.getItem('sample-count'))).toBeNull();
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  await expect(panel).toContainText('En cours · Éditeur');
  await page.clock.runFor(3100);
  await expect(panel).toContainText('En cours · Terminal');
  await expect(panel.locator('.focus-app-row').filter({hasText:'Éditeur'})).toContainText('3 s');
  expect((await saved(page)).activity.apps).toEqual([]);
  await page.clock.runFor(60000);
  expect((await saved(page)).activity.apps.some(app=>app.name==='Terminal'&&app.seconds>=20)).toBe(true);
  await page.getByRole('button',{name:'Suspendre',exact:true}).click();
  await page.clock.runFor(500);
  expect((await saved(page)).activity.apps.map(app=>app.name).sort()).toEqual(['Terminal','Éditeur']);
  const count=await page.evaluate(()=>localStorage.getItem('sample-count'));
  await page.clock.runFor(6000);
  expect(await page.evaluate(()=>localStorage.getItem('sample-count'))).toBe(count);
  await panel.getByRole('switch').click();
  await page.getByRole('button',{name:'Reprendre',exact:true}).click();
  await page.clock.runFor(6000);
  expect(await page.evaluate(()=>localStorage.getItem('sample-count'))).toBe(count);
  await page.getByRole('button',{name:'Terminer la session',exact:true}).click();
  await page.clock.runFor(500);
  const data=await saved(page);
  expect(data.sessions).toHaveLength(1);
  expect(data.sessions[0].minutes).toBeGreaterThanOrEqual(1);
  expect(data.activity.enabled).toBe(false);
});

test('application periods aggregate each day once, filter names and restore cleared activity',async({page},testInfo)=>{
  await open(page,data=>{
    data.activity={enabled:false,day:day(0),apps:[{name:'Code',seconds:3600},{name:'Firefox',seconds:1800}],history:[{day:day(0),apps:[{name:'Code',seconds:9999}]},{day:day(-2),apps:[{name:'Code',seconds:1800},{name:'Terminal',seconds:600}]},{day:day(-10),apps:[{name:'Firefox',seconds:3600}]},{day:day(-40),apps:[{name:'Old',seconds:9999}]}]};
  });
  await page.getByRole('navigation',{name:'Outils'}).getByRole('button',{name:'Focus',exact:true}).click();
  const panel=page.locator('.focus-activity');
  await expect(panel.locator('.focus-activity-summary strong').first()).toHaveText('1 h 30');
  await panel.getByRole('button',{name:'7 jours',exact:true}).click();
  await expect(panel.locator('.focus-activity-summary strong').first()).toHaveText('2 h 10');
  await expect(panel.locator('.focus-app-row')).toHaveCount(3);
  await panel.getByRole('button',{name:'30 jours',exact:true}).click();
  await expect(panel.locator('.focus-activity-summary strong').first()).toHaveText('3 h 10');
  await panel.getByLabel('Rechercher une application').fill('fire');
  await expect(panel.locator('.focus-app-row')).toHaveCount(1);
  await expect(panel.locator('.focus-app-row')).toContainText('Firefox');
  await expect(panel.locator('.focus-app-row')).toContainText('1 h 30');
  await panel.getByLabel('Rechercher une application').fill('');
  await panel.getByRole('button',{name:'Aujourd’hui',exact:true}).click();
  await panel.getByRole('button',{name:'Effacer',exact:true}).click();
  await expect(panel.locator('.focus-activity-summary strong').first()).toHaveText('0 min');
  await page.locator('.toast').filter({hasText:'Activité du jour effacée'}).getByRole('button',{name:'Annuler'}).click();
  await expect(panel.locator('.focus-activity-summary strong').first()).toHaveText('1 h 30');
  await expect.poll(async()=> (await saved(page)).activity.history.some(entry=>entry.day===day(-10))).toBe(true);
  await page.screenshot({path:testInfo.outputPath('activity-periods.png'),fullPage:true});
});

test('reminders search includes checklist steps, filters statuses and postpones with undo',async({page},testInfo)=>{
  await open(page,data=>{
    data.reminders=[{id:'late',title:'Envoyer le dossier',at:`${day(-1)}T09:00`,note:'Document signé',projectId:'',done:false,notified:true,createdAt:''},{id:'later',title:'Acheter du café',at:`${day(1)}T09:00`,note:'',projectId:'',done:false,notified:false,createdAt:''}];
    data.checklists=[{id:'list',title:'Soutenance',items:[{id:'step',text:'Relire le dossier',done:false}],projectId:'',remindAt:'',notified:false,createdAt:'',source:'manual'}];
  });
  await page.getByRole('navigation',{name:'Navigation principale'}).getByRole('button',{name:/Rappels/}).click();
  const search=page.getByLabel('Rechercher dans les rappels et checklists');
  await search.fill('dossier');
  await expect(page.locator('.reminder-row')).toHaveCount(1);
  await expect(page.getByRole('article',{name:'Checklist : Soutenance'})).toBeVisible();
  await search.fill('café');
  await expect(page.getByRole('article',{name:'Checklist : Soutenance'})).toHaveCount(0);
  await page.getByRole('button',{name:'Effacer la recherche'}).click();
  await page.getByRole('group',{name:'Filtrer les rappels'}).getByRole('button',{name:/En retard/}).click();
  await expect(page.locator('.reminder-row')).toHaveCount(1);
  await page.getByRole('button',{name:'Autres reports pour Envoyer le dossier'}).click();
  await page.getByRole('menuitem',{name:'Demain à 09:00'}).click();
  await expect(page.locator('.reminder-row')).toHaveCount(0);
  await expect.poll(async()=> (await saved(page)).reminders[0]).toMatchObject({at:`${day(1)}T09:00`,notified:false});
  await page.locator('.toast').filter({hasText:'Rappel reporté'}).getByRole('button',{name:'Annuler'}).click();
  await expect(page.locator('.reminder-row')).toHaveCount(1);
  const checklist=page.getByRole('article',{name:'Checklist : Soutenance'});
  await checklist.getByRole('textbox',{name:'Ajouter une étape à Soutenance'}).fill('Répéter');
  await checklist.getByRole('button',{name:'Ajouter l’étape à Soutenance'}).click();
  await expect(checklist.getByRole('checkbox',{name:'Répéter',exact:true})).toBeVisible();
  await page.getByRole('group',{name:'Filtrer les rappels'}).getByRole('button',{name:/En attente/}).click();
  await page.screenshot({path:testInfo.outputPath('reminders-overview.png'),fullPage:true});
});
