import { describe,it,expect } from 'vitest';
import { initialWorkspace,workspaceSchema,addStarterKit,projectProgress,weekFocus,eventSchema } from './model';
describe('workspace integrity',()=>{
  it('migrates academic defaults, strips unknown data and rejects broken links',()=>{
    const data=initialWorkspace();const {academics,...legacy}=data;void academics;
    expect(workspaceSchema.parse({...legacy,apiKey:'must-not-persist'})).toEqual(data);
    expect(workspaceSchema.safeParse({...data,tickets:[{id:'a',title:'Broken',projectId:'missing',description:'',status:'todo',priority:'low',due:'',createdAt:''}]}).success).toBe(false);
  });
  it('rejects impossible dates and GPA values outside 0–4',()=>{
    const event={id:'1',title:'Test',date:'2027-02-31',time:'10:00',duration:60,kind:'campus',location:''};
    expect(eventSchema.safeParse(event).success).toBe(false);
    expect(eventSchema.safeParse({...event,date:'2028-02-29'}).success).toBe(true);
    const data=initialWorkspace();expect(workspaceSchema.safeParse({...data,academics:{...data.academics,officialGpa:4.1}}).success).toBe(false);
    expect(workspaceSchema.parse({...data,academics:{...data.academics,officialGpa:0}}).academics.officialGpa).toBe(0);
  });
  it('keeps starter kit idempotent and counts actual completed tickets',()=>{
    const data=addStarterKit(initialWorkspace());expect(addStarterKit(data).projects).toHaveLength(3);expect(addStarterKit(data).tickets).toHaveLength(6);
    const project=data.projects[0];data.tickets[0].status='done';expect(projectProgress(project.id,data.tickets)).toBe(50);
  });
  it('uses calendar days to group focus across the week',()=>{
    const monday=new Date(2026,10,2,12);const days=weekFocus([{id:'a',projectId:'',minutes:25,at:monday.toISOString()}],monday);
    expect(days[0].minutes).toBe(25);expect(days.map(d=>d.minutes).reduce((a,b)=>a+b,0)).toBe(25);expect(days[6].date).toBe('2026-11-08');
  });
});
