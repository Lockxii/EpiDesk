// A checklist the user ticks: shown under the answer of the agent that wrote it and in the Rappels page, from the same data.
import { Check } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { Checklist, Workspace } from './model';
import { useStore } from './store';

type Update = (change: (prev: Workspace) => Workspace) => void;
/** Changes one checklist of the workspace. A reminder already announced is announced again when its time is moved. */
export const patchChecklist = (update: Update, id: string, change: (list: Checklist) => Checklist) => update(prev => ({ ...prev, checklists: prev.checklists.map(item => item.id === id ? change(item) : item) }));
export const checklistProgress = (list: Pick<Checklist, 'items'>) => { const done = list.items.filter(step => step.done).length; return { done, total: list.items.length, complete: list.items.length > 0 && done === list.items.length }; };

export function ChecklistProgress({ done, total }: { done: number; total: number }) {
  return <span className={`checklist-progress ${total > 0 && done === total ? 'is-complete' : ''}`} role="img" aria-label={`${done} étape${done > 1 ? 's' : ''} validée${done > 1 ? 's' : ''} sur ${total}`}><i style={{ '--ratio': total ? done / total : 0 } as CSSProperties} /><b>{done}/{total}</b></span>;
}
/** The steps, each one with its box to tick. `extra` adds something at the end of a line (the Rappels page puts a delete button there). */
export function ChecklistSteps({ list, extra }: { list: Checklist; extra?: (step: Checklist['items'][number]) => React.ReactNode }) {
  const { update } = useStore();
  return <ul className="checklist-steps">{list.items.map(step => <li key={step.id} className={step.done ? 'is-done' : ''}>
    <label><input type="checkbox" checked={step.done} onChange={() => patchChecklist(update, list.id, item => ({ ...item, items: item.items.map(other => other.id === step.id ? { ...other, done: !other.done } : other) }))} /><span className="checklist-box" aria-hidden="true"><Check size={12} strokeWidth={3} /></span><span className="checklist-text">{step.text}</span></label>{extra?.(step)}
  </li>)}</ul>;
}
