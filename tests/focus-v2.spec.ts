import { test,expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { initialWorkspace } from '../src/model';

const fixedDate=new Date('2026-11-06T12:00:00Z');
async function seed(page:Page,legacy=false){
  const workspace:Record<string,unknown>={...initialWorkspace()};
  if(legacy){
    delete workspace.activity;
    workspace.tickets=[{id:'legacy-ticket',title:'Mon ancien ticket',description:'À conserver',projectId:'',status:'doing',priority:'high',due:'',createdAt:'2026-10-01T10:00:00Z'}];
  }
  await page.addInitScript(data=>{if(!localStorage.getItem('epidesk-workspace'))localStorage.setItem('epidesk-workspace',JSON.stringify(data));},workspace);
  // Start one second early: pauseAt refuses a time the page clock has already passed, even by a millisecond.
  await page.clock.install({time:new Date(fixedDate.getTime()-1000)});
  await page.clock.pauseAt(fixedDate);
  await page.goto('/');
  await expect(page.getByRole('navigation',{name:'Outils'})).toBeVisible();
}
async function focus(page:Page){await page.getByRole('navigation',{name:'Outils'}).getByRole('button',{name:'Focus',exact:true}).click();await expect(page.getByRole('heading',{name:'Focus',exact:true})).toBeVisible();}
async function saved(page:Page){return page.evaluate(()=>JSON.parse(localStorage.getItem('epidesk-workspace')||'{}'));}

test('custom duration survives pause, navigation and reload without counting closed time',async({page})=>{
  await seed(page);await focus(page);
  await page.getByRole('button',{name:'Pomodoro',exact:true}).click();
  await page.getByRole('button',{name:'Durée personnalisée',exact:true}).click();
  await page.getByLabel('Minutes',{exact:true}).fill('17');
  await page.getByRole('button',{name:'Appliquer',exact:true}).click();
  await expect(page.getByRole('timer')).toHaveText('17:00');
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  await page.clock.runFor(3000);
  await expect(page.getByRole('timer')).toHaveText('16:57');
  await page.getByRole('button',{name:'Suspendre',exact:true}).click();
  await page.getByRole('navigation',{name:'Navigation principale'}).getByRole('button',{name:'Notes',exact:true}).click();
  await page.clock.runFor(120000);
  await focus(page);
  await expect(page.getByRole('timer')).toHaveText('16:57');
  await page.reload();await focus(page);
  await page.clock.runFor(60000);
  await expect(page.getByRole('timer')).toHaveText('16:57');
  await expect(page.getByRole('button',{name:'Reprendre',exact:true})).toBeVisible();
  expect((await saved(page)).sessions).toEqual([]);
  await page.getByRole('button',{name:'Reprendre',exact:true}).click();
  await page.clock.runFor(2000);
  await expect(page.getByRole('timer')).toHaveText('16:55');
});

test('stopwatch credits only active time and records a completed session once',async({page})=>{
  await seed(page);await focus(page);
  await page.getByRole('button',{name:'Chronomètre',exact:true}).click();
  await expect(page.getByRole('timer')).toHaveText('00:00');
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  await page.clock.runFor(30000);
  await page.getByRole('button',{name:'Suspendre',exact:true}).click();
  await page.clock.runFor(120000);
  await expect(page.getByRole('timer')).toHaveText('00:30');
  await page.getByRole('button',{name:'Reprendre',exact:true}).click();
  await page.clock.runFor(31000);
  await expect(page.getByRole('timer')).toHaveText('01:01');
  await page.getByRole('button',{name:'Terminer la session',exact:true}).click();
  await page.clock.runFor(500);
  expect((await saved(page)).sessions).toHaveLength(1);
  expect((await saved(page)).sessions[0].minutes).toBe(1.01);
  await expect(page.getByRole('timer')).toHaveText('00:00');
  await expect(page.locator('.focus-session-list>div')).toHaveCount(1);
  await page.clock.runFor(120000);
  expect((await saved(page)).sessions).toHaveLength(1);
});

test('tracking stays off by default; focus is usable in dark and light themes',async({page},testInfo)=>{
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  await seed(page);await focus(page);
  await expect(page.getByRole('switch',{name:'Suivi des applications'})).toHaveAttribute('aria-checked','false');
  await expect(page.getByRole('switch',{name:'Suivi des applications'})).toBeDisabled();
  await expect(page.getByText('Disponible dans l’application de bureau.',{exact:true})).toBeVisible();
  expect((await saved(page)).activity).toEqual({enabled:false,day:'',apps:[],history:[]});
  await page.screenshot({path:testInfo.outputPath('focus-dark.png'),fullPage:true,animations:'disabled'});
  await page.getByRole('button',{name:'Activer le thème clair',exact:true}).click();
  await page.clock.runFor(500);
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  await page.screenshot({path:testInfo.outputPath('focus-light.png'),fullPage:true,animations:'disabled'});
  await page.setViewportSize({width:960,height:720});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('legacy workspace gains activity and ticket defaults without changing existing content',async({page})=>{
  await seed(page,true);
  await page.getByRole('navigation',{name:'Navigation principale'}).getByRole('button',{name:'Tickets',exact:true}).click();
  await expect(page.getByTestId('ticket-card-legacy-ticket')).toBeVisible();
  await page.getByRole('button',{name:'Activer le thème clair',exact:true}).click();
  await page.clock.runFor(500);
  const workspace=await saved(page);
  expect(workspace.activity).toEqual({enabled:false,day:'',apps:[],history:[]});
  expect(workspace.tickets[0]).toMatchObject({id:'legacy-ticket',title:'Mon ancien ticket',description:'À conserver',status:'doing',priority:'high',color:'',labels:[],order:0,checklist:[]});
  await page.reload();await focus(page);
  await expect(page.getByRole('timer')).toHaveText('00:00');
  await expect(page.getByRole('switch',{name:'Suivi des applications'})).toHaveAttribute('aria-checked','false');
});
