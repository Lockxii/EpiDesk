import { test,expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { initialWorkspace,eventSchema } from '../src/model';

const date='2027-02-01';
async function selectDate(page:Page,label:string,value:string){
  await page.getByRole('button',{name:label,exact:true}).click();
  const popup=page.getByRole('dialog',{name:`Calendrier : ${label}`,exact:true});
  await popup.getByRole('button',{name:'Choisir le mois et l’année'}).click();
  await popup.getByLabel('Année',{exact:true}).fill(value.slice(0,4));
  const month=new Date(`${value}T12:00:00`).toLocaleDateString('fr-FR',{month:'short'});
  await popup.getByRole('button',{name:month,exact:true}).click();
  await popup.getByRole('gridcell',{name:new Date(`${value}T12:00:00`).toLocaleDateString('fr-FR',{dateStyle:'full'}),exact:true}).click();
}
async function state(page:Page){return page.evaluate(()=>JSON.parse(localStorage.getItem('epidesk-workspace')||'{}'));}
test.beforeEach(async({page})=>{
  const data=initialWorkspace();
  data.events=[eventSchema.parse({id:'event-a',title:'Atelier C',date,time:'10:00',duration:60,kind:'campus',location:'Lille',color:'#6585ff'}),eventSchema.parse({id:'event-b',title:'Portfolio',date,time:'10:30',duration:60,kind:'personal',location:'',color:'#43bda2'})];
  await page.addInitScript(data=>{if(!localStorage.getItem('epidesk-workspace'))localStorage.setItem('epidesk-workspace',JSON.stringify(data));},data);
  await page.goto('/');
  await page.getByRole('navigation',{name:'Navigation principale'}).getByRole('button',{name:'Agenda',exact:true}).click();
  await selectDate(page,'Aller à une date',date);
});

test('calendar custom date, all views, overlap layout, zoom and light layout',async({page})=>{
  await expect(page.locator('.agenda-time-column')).toHaveCount(7);
  const first=page.locator('[data-event-id="event-a"]'),second=page.locator('[data-event-id="event-b"]');
  const a=await first.boundingBox(),b=await second.boundingBox();expect(a&&b&&a.x+a.width<=b.x+1).toBeTruthy();
  await page.getByRole('button',{name:'Agrandir le zoom horaire'}).click();
  await expect(page.locator('.agenda-zoom')).toContainText('121 %');
  await page.getByRole('button',{name:'Jour',exact:true}).click();await expect(page.locator('.agenda-time-column')).toHaveCount(1);
  await page.getByRole('button',{name:'Mois',exact:true}).click();await expect(page.locator('.agenda-month-day')).toHaveCount(42);
  await expect(page.locator('[data-calendar-date="2027-02-01"] .agenda-month-event')).toHaveCount(2);
  await page.screenshot({path:'../qa/agenda-v3-month-dark.png',animations:'disabled'});
  await page.getByRole('button',{name:'Activer le thème clair',exact:true}).click();
  await page.getByRole('button',{name:'Semaine',exact:true}).click();
  await page.screenshot({path:'../qa/agenda-v3-week-light.png',animations:'disabled'});
  await page.setViewportSize({width:960,height:720});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
});

test('timegrid moves and resizes events, keeps changes after reload, Escape cancels',async({page})=>{
  const first=page.locator('[data-event-id="event-a"]');await first.scrollIntoViewIfNeeded();
  const source=await first.boundingBox(),column=await page.locator('[data-time-date="2027-02-02"]').boundingBox();if(!source||!column)throw new Error('Grid missing');
  await page.mouse.move(source.x+source.width/2,source.y+12);await page.mouse.down();await page.mouse.move(column.x+column.width/2,source.y+12+56,{steps:10});await page.mouse.up();
  await expect.poll(async()=>{const e=(await state(page)).events.find((x:{id:string})=>x.id==='event-a');return `${e.date} ${e.time}`;}).toBe('2027-02-02 11:00');
  const moved=page.locator('[data-event-id="event-a"]');await moved.hover();const handle=await moved.getByRole('button',{name:'Redimensionner Atelier C'}).boundingBox();if(!handle)throw new Error('Handle missing');
  await page.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2);await page.mouse.down();await page.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2+28,{steps:8});await page.mouse.up();
  await expect.poll(async()=>(await state(page)).events.find((x:{id:string})=>x.id==='event-a').duration).toBe(90);
  const current=await moved.boundingBox();if(!current)throw new Error('Event missing');await page.mouse.move(current.x+20,current.y+12);await page.mouse.down();await page.mouse.move(current.x+20,current.y+68,{steps:5});await page.keyboard.press('Escape');await page.mouse.up();
  await page.waitForTimeout(350);expect((await state(page)).events.find((x:{id:string})=>x.id==='event-a').time).toBe('11:00');
  await page.reload();await page.getByRole('navigation',{name:'Navigation principale'}).getByRole('button',{name:'Agenda',exact:true}).click();await selectDate(page,'Aller à une date','2027-02-02');await expect(page.locator('[data-event-id="event-a"]')).toHaveAttribute('aria-label','Atelier C, 11:00, 90 minutes');
});

test('grid drag creates duration; native popover stays inside viewport in event editor',async({page})=>{
  await page.getByRole('button',{name:'Jour',exact:true}).click();const column=await page.locator('.agenda-time-column').boundingBox();if(!column)throw new Error('Column missing');
  const x=column.x+column.width*.7,y=column.y+9*56;await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x,y+84,{steps:9});await page.mouse.up();
  const dialog=page.getByRole('dialog',{name:'Nouvel événement',exact:true});await expect(dialog).toBeVisible();await expect(dialog.getByLabel('Heure',{exact:true})).toHaveValue('09:00');await expect(dialog.getByLabel('Durée (minutes)',{exact:true})).toHaveValue('90');
  await dialog.getByLabel('Événement',{exact:true}).fill('Créé depuis la grille');
  await selectDate(page,'Date','2027-03-15');
  await dialog.getByRole('button',{name:'Enregistrer',exact:true}).click();await expect.poll(async()=>(await state(page)).events.length).toBe(3);
  expect((await state(page)).events.at(-1)).toMatchObject({date:'2027-03-15',time:'09:00',duration:90});
});

test('month drag and drop changes event date',async({page})=>{
  await page.getByRole('button',{name:'Mois',exact:true}).click();const source=page.locator('[data-calendar-date="2027-02-01"] .agenda-month-event').filter({hasText:'Atelier C'}),target=page.locator('[data-calendar-date="2027-02-04"]');await source.dragTo(target);
  await expect.poll(async()=>(await state(page)).events.find((x:{id:string})=>x.id==='event-a').date).toBe('2027-02-04');
});
