import { defineConfig } from '@playwright/test';
import config from './playwright.config';
export default defineConfig({...config,use:{...config.use,baseURL:'http://127.0.0.1:1440'},webServer:{command:'npm run dev -- --port 1440',url:'http://127.0.0.1:1440',reuseExistingServer:true,timeout:30000}});
