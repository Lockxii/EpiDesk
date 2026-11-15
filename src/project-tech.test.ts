import {describe,it,expect} from 'vitest';
import {detectProjectTech} from './project-tech';
import {initialWorkspace,workspaceSchema,ticketSchema,projectProgress,ticketDone} from './model';
describe('project technology and board migration',()=>{
  it('detects standalone technologies without matching letters inside names',()=>{
    expect(detectProjectTech('Les bases du C')?.id).toBe('c');
    expect(detectProjectTech('Moteur C++')?.id).toBe('cpp');
    expect(detectProjectTech('Mon API Python')?.id).toBe('python');
    expect(detectProjectTech('React dashboard')?.id).toBe('react');
    expect(detectProjectTech('Projet classique')).toBe(null);
    expect(detectProjectTech('Portfolio perso',['TypeScript'])?.id).toBe('html5');
    expect(detectProjectTech('API',['Rust'])?.id).toBe('rust');
  });
  it('migrates old fields and counts custom completed states consistently',()=>{
    const data=initialWorkspace();const old={...data} as Record<string,unknown>;delete old.board;
    const migrated=workspaceSchema.parse(old);expect(migrated.board.columns).toHaveLength(5);
    const t=ticketSchema.parse({id:'t',title:'Test',description:'',projectId:'',status:'todo',priority:'medium',due:'',createdAt:''});
    expect(t.comments).toEqual([]);migrated.board.columns.push({id:'delivered',name:'Livré',color:'#2255aa',done:true});t.status='delivered';
    expect(ticketDone(t,migrated)).toBe(true);expect(projectProgress('',[t],migrated)).toBe(100);
    expect(workspaceSchema.safeParse({...migrated,tickets:[{...t,status:'missing'}]}).success).toBe(false);
    expect(workspaceSchema.safeParse({...migrated,board:{...migrated.board,columns:[migrated.board.columns[0],migrated.board.columns[0]]}}).success).toBe(false);
  });
});
