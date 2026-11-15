import {defineConfig} from '@playwright/test';
import base from './playwright.config';
export default defineConfig({...base,testMatch:'**/polish-v3.spec.ts',use:{...base.use,baseURL:'http://127.0.0.1:1453',viewport:{width:1024,height:700}},webServer:{command:'npm run preview -- --port 1453',url:'http://127.0.0.1:1453',reuseExistingServer:true,timeout:30000}});
