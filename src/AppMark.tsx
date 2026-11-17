// The mark of an application in the activity lists: its real icon when the desktop side could read it from the
// program, its initials otherwise. Icons are asked for in one batch, kept while the app runs, and asked for again
// at most once a minute for the names still without one (an application gets its icon the first time it is seen).
import { useEffect, useState } from 'react';
import { appIcons } from './bridge';

const icons = new Map<string, string>(), asked = new Map<string, number>(), waiting = new Set<string>(), listeners = new Set<() => void>();
let scheduled = false;
function request(name: string) {
  if (icons.has(name) || Date.now() - (asked.get(name) ?? 0) < 60_000) return;
  asked.set(name, Date.now()); waiting.add(name);
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(() => {
    scheduled = false;
    const names = [...waiting]; waiting.clear();
    void appIcons(names).then(found => {
      let changed = false;
      for (const [key, address] of Object.entries(found)) if (typeof address === 'string' && address.startsWith('data:image/png;base64,')) { icons.set(key, address); changed = true; }
      if (changed) listeners.forEach(listener => listener());
    }, () => undefined);
  });
}
export const appInitials = (name: string) => name.split(/\s+/).map(part => part[0]).slice(0, 2).join('').toUpperCase();
export function AppMark({ name, index }: { name: string; index: number }) {
  const [, refresh] = useState(0);
  useEffect(() => { const listener = () => refresh(value => value + 1); listeners.add(listener); request(name); return () => { listeners.delete(listener); }; }, [name]);
  const icon = icons.get(name);
  return <span className={`focus-app-mark color-${index % 4} ${icon ? 'has-icon' : ''}`} aria-hidden="true">{icon ? <img src={icon} alt="" draggable={false} /> : appInitials(name)}</span>;
}
