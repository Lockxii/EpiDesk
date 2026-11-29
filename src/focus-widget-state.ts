import { z } from 'zod';
import type { Timer } from './focus-timing';
export const focusCommand = z.discriminatedUnion('type', [
  z.object({type:z.enum(['ready','pause','start','stop','extend','close'])}),
  z.object({type:z.literal('add-task'),text:z.string().trim().min(1).max(300)}),
  z.object({type:z.enum(['toggle-task','delete-task']),id:z.string().min(1).max(100)}),
]);
export type FocusCommand = z.infer<typeof focusCommand>;
export type FocusSnapshot = {
  timer:Timer;seconds:number;project:string;theme:'light'|'dark';accent:string;reduceMotion:boolean;
  tasks:{id:string;text:string;done:boolean}[];apps:{name:string;seconds:number}[];tracking:boolean;trackingReason:string;activeApp:string;
  reward:{minutes:number;xp:number;extend:boolean}|null;
};
export const FOCUS_TASKS = 'epidesk-focus-tasks';
