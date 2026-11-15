import { defineConfig } from '@playwright/test';
import config from './playwright.config';
export default defineConfig({...config,use:{...config.use,baseURL:'http://127.0.0.1:1422'},webServer:{command:'npm run preview -- --port 1422',url:'http://127.0.0.1:1422',reuseExistingServer:true,timeout:30000}});
