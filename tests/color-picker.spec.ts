import {test,expect} from '@playwright/test';

test('custom palette stays in a compact window, validates hex and saves the ticket colour',async({page})=>{
  await page.setViewportSize({width:1024,height:700});
  await page.goto('/');
  await page.getByRole('navigation',{name:'Navigation principale'}).getByRole('button',{name:'Tickets',exact:true}).click();
  await page.getByRole('button',{name:'Nouveau ticket',exact:true}).click();
  await page.getByLabel('Titre',{exact:true}).fill('Carte palette');
  await expect(page.locator('input[type=color]')).toHaveCount(0);
  await page.getByRole('button',{name:'Couleur du ticket',exact:true}).click();
  const palette=page.locator('.color-popup');
  await expect(palette).toBeVisible();
  const bounds=await palette.boundingBox();
  expect(bounds).not.toBeNull();expect(bounds!.x).toBeGreaterThanOrEqual(0);expect(bounds!.y).toBeGreaterThanOrEqual(0);expect(bounds!.y+bounds!.height).toBeLessThanOrEqual(700);
  await palette.getByRole('textbox',{name:'Code hexadécimal'}).fill('#zzzzzz');
  await expect(palette.getByRole('button',{name:'Appliquer'})).toBeDisabled();
  await palette.getByRole('textbox',{name:'Code hexadécimal'}).fill('#476baf');
  await palette.getByRole('button',{name:'Appliquer'}).click();
  await expect(palette).toHaveCount(0);
  await page.getByRole('button',{name:'Couleur du ticket',exact:true}).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.color-popup')).toHaveCount(0);
  await expect(page.locator('form.tb-detail')).toBeVisible();
  await page.getByRole('button',{name:'Créer le ticket',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('epidesk-workspace')||'{}').tickets?.[0]?.color)).toBe('#476baf');
  await page.reload();
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('epidesk-workspace')||'{}').tickets?.[0]?.color)).toBe('#476baf');
});
