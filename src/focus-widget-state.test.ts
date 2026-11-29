import {describe,it,expect} from 'vitest';
import {focusCommand} from './focus-widget-state';
describe('companion commands',()=>{
  it('accepts only bounded known commands before touching the authoritative workspace',()=>{
    expect(focusCommand.parse({type:'add-task',text:'  Relire le parser  '})).toEqual({type:'add-task',text:'Relire le parser'});
    for(const value of [{type:'add-task',text:' '},{type:'add-task',text:'x'.repeat(301)},{type:'toggle-task',id:''},{type:'overwrite',data:{}},null])expect(focusCommand.safeParse(value).success).toBe(false);
  });
});
