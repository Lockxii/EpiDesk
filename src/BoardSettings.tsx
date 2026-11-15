import { useState } from 'react';
import { ArrowDown, ArrowUp, Check, Columns3, Flag, Palette, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useStore } from './store';
import { uid } from './model';
import type { Workspace } from './model';
import { Button, Field, IconButton, Modal, Select } from './ui';
import { ColorPicker } from './ColorPicker';
import './board-settings.css';

type Tab = 'columns' | 'priorities' | 'colors';
type Entry = { id: string; name: string; color: string; done?: boolean };
type Edit = { kind: 'columns' | 'priorities'; entry: Entry; fresh: boolean };
type Removal = { kind: 'columns' | 'priorities'; entry: Entry; destination: string };

export function BoardSettings({ initialTab = 'columns', autoAdd = false }: { initialTab?: Tab; autoAdd?: boolean }) {
  const { data, update, toast } = useStore();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [edit, setEdit] = useState<Edit | null>(() => autoAdd ? { kind: 'columns', fresh: true, entry: { id: uid(), name: '', color: '#6586ff', done: false } } : null);
  const [removing, setRemoving] = useState<Removal | null>(null);
  const [color, setColor] = useState('#6586ff');
  const entries = tab === 'colors' ? [] : data.board[tab];
  const reorder = (kind: 'columns' | 'priorities', id: string, direction: number) => update(current => {
    const values = [...current.board[kind]], from = values.findIndex(item => item.id === id), to = from + direction;
    if (from < 0 || to < 0 || to >= values.length) return current;
    [values[from], values[to]] = [values[to], values[from]];
    return { ...current, board: { ...current.board, [kind]: values } } as Workspace;
  });
  const openDelete = (kind: 'columns' | 'priorities', entry: Entry) => setRemoving({ kind, entry, destination: data.board[kind].find(item => item.id !== entry.id)?.id || '' });
  const remove = () => {
    if (!removing?.destination) return;
    const { kind, entry, destination } = removing;
    update(current => {
      if (current.board[kind].length <= 1 || !current.board[kind].some(item => item.id === destination)) return current;
      let nextOrder = Math.max(-1, ...current.tickets.filter(ticket => ticket.status === destination).map(ticket => ticket.order)) + 1;
      return { ...current, board: { ...current.board, [kind]: current.board[kind].filter(item => item.id !== entry.id) }, tickets: current.tickets.map(ticket => kind === 'columns' && ticket.status === entry.id ? { ...ticket, status: destination, order: nextOrder++ } : kind === 'priorities' && ticket.priority === entry.id ? { ...ticket, priority: destination } : ticket) } as Workspace;
    });
    setRemoving(null); toast(removing.kind === 'columns' ? 'Statut supprimé' : 'Priorité supprimée');
  };
  const saveEntry = () => {
    if (!edit?.entry.name.trim() || !/^#[0-9a-f]{6}$/i.test(edit.entry.color)) return;
    const { kind, fresh } = edit, entry = { ...edit.entry, name: edit.entry.name.trim() };
    update(current => {
      if (fresh && current.board[kind].length >= (kind === 'columns' ? 20 : 12)) return current;
      const value = kind === 'columns' ? { ...entry, done: !!entry.done } : { id: entry.id, name: entry.name, color: entry.color };
      return { ...current, board: { ...current.board, [kind]: fresh ? [...current.board[kind], value] : current.board[kind].map(item => item.id === entry.id ? value : item) } } as Workspace;
    });
    setEdit(null);
  };
  return <div className="board-settings">
    <div className="board-settings-tabs" role="tablist" aria-label="Personnaliser le tableau">
      {([{ id: 'columns', name: 'Statuts', icon: Columns3 }, { id: 'priorities', name: 'Priorités', icon: Flag }, { id: 'colors', name: 'Couleurs', icon: Palette }] as const).map(item => <button key={item.id} role="tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)}><item.icon size={15} />{item.name}</button>)}
    </div>
    {tab !== 'colors' ? <div role="tabpanel" aria-label={tab === 'columns' ? 'Statuts' : 'Priorités'}>
      <div className="board-setting-list">{entries.map((entry, index) => <div className="board-setting-row" key={entry.id} data-testid={`board-setting-${entry.id}`}>
        <span className="board-setting-color" style={{ background: entry.color }} />
        <div className="board-setting-name"><strong>{entry.name}</strong>{tab === 'columns' && Boolean((entry as Entry).done) && <small><Check size={11} />Terminé</small>}</div>
        <div className="board-setting-controls"><IconButton label={`Monter ${entry.name}`} disabled={index === 0} onClick={() => reorder(tab, entry.id, -1)}><ArrowUp size={14} /></IconButton><IconButton label={`Descendre ${entry.name}`} disabled={index === entries.length - 1} onClick={() => reorder(tab, entry.id, 1)}><ArrowDown size={14} /></IconButton><IconButton label={`Modifier ${entry.name}`} onClick={() => setEdit({ kind: tab, entry: { ...entry }, fresh: false })}><Pencil size={14} /></IconButton><IconButton label={`Supprimer ${entry.name}`} disabled={entries.length <= 1} onClick={() => openDelete(tab, entry)}><Trash2 size={14} /></IconButton></div>
      </div>)}</div>
      <Button className="board-setting-add" disabled={entries.length >= (tab === 'columns' ? 20 : 12)} onClick={() => setEdit({ kind: tab, fresh: true, entry: { id: uid(), name: '', color: data.board.colors[entries.length % data.board.colors.length] || '#6586ff', ...(tab === 'columns' ? { done: false } : {}) } })}><Plus size={15} />{tab === 'columns' ? 'Ajouter un statut' : 'Ajouter une priorité'}</Button>
    </div> : <div className="board-palette" role="tabpanel" aria-label="Couleurs">
      <div className="board-palette-grid">{data.board.colors.map(value => <div className="board-palette-item" key={value}><span style={{ background: value }} /><code>{value.toUpperCase()}</code><IconButton label={`Retirer la couleur ${value}`} disabled={data.board.colors.length <= 1} onClick={() => update(current => ({ ...current, board: { ...current.board, colors: current.board.colors.filter(item => item !== value) } }))}><X size={13} /></IconButton></div>)}</div>
      <form className="board-palette-add" onSubmit={event => { event.preventDefault(); if (/^#[0-9a-f]{6}$/i.test(color) && !data.board.colors.some(value => value.toLowerCase() === color.toLowerCase()) && data.board.colors.length < 24) update(current => ({ ...current, board: { ...current.board, colors: [...current.board.colors, color] } })); }}><ColorPicker label="Nouvelle couleur" value={/^#[0-9a-f]{6}$/i.test(color) ? color : '#6586ff'} onChange={setColor} colors={data.board.colors} compact /><input className="board-color-hex input" aria-label="Code couleur" value={color} pattern="#[0-9a-fA-F]{6}" maxLength={7} required onChange={event => setColor(event.target.value)} /><Button type="submit" disabled={!/^#[0-9a-f]{6}$/i.test(color) || data.board.colors.length >= 24 || data.board.colors.some(value => value.toLowerCase() === color.toLowerCase())}><Plus size={15} />Ajouter</Button></form>
    </div>}
    {edit && <Modal title={edit.fresh ? edit.kind === 'columns' ? 'Nouveau statut' : 'Nouvelle priorité' : edit.kind === 'columns' ? 'Modifier le statut' : 'Modifier la priorité'} onClose={() => setEdit(null)}><form className="stack board-entry-form" onSubmit={event => { event.preventDefault(); saveEntry(); }}><Field label="Nom"><input autoFocus className="input" required maxLength={40} value={edit.entry.name} onChange={event => setEdit({ ...edit, entry: { ...edit.entry, name: event.target.value } })} /></Field><Field label="Couleur"><ColorPicker label="Couleur personnalisée" value={edit.entry.color} onChange={color => setEdit({ ...edit, entry: { ...edit.entry, color } })} colors={data.board.colors} /></Field>{edit.kind === 'columns' && <label className="board-done-setting"><input type="checkbox" checked={!!edit.entry.done} onChange={event => setEdit({ ...edit, entry: { ...edit.entry, done: event.target.checked } })} /><span>Les tickets de ce statut sont terminés<small>Elles comptent dans l’avancement et les XP.</small></span></label>}<div className="form-actions"><Button onClick={() => setEdit(null)}>Annuler</Button><Button type="submit" variant="primary" disabled={!edit.entry.name.trim()}>Enregistrer</Button></div></form></Modal>}
    {removing && <Modal title={removing.kind === 'columns' ? 'Supprimer ce statut ?' : 'Supprimer la priorité ?'} onClose={() => setRemoving(null)}><p className="board-delete-copy">{data.tickets.filter(ticket => removing.kind === 'columns' ? ticket.status === removing.entry.id : ticket.priority === removing.entry.id).length} ticket(s) seront conservés et déplacés vers :</p><Select label="Déplacer les tickets vers" value={removing.destination} onChange={destination => setRemoving({ ...removing, destination })} options={data.board[removing.kind].filter(entry => entry.id !== removing.entry.id).map(entry => ({ value: entry.id, label: entry.name, color: entry.color }))} /><div className="form-actions"><Button onClick={() => setRemoving(null)}>Annuler</Button><Button variant="danger" onClick={remove}>Supprimer et déplacer</Button></div></Modal>}
  </div>;
}
