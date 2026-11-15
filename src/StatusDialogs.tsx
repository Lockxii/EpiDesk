import { useState } from 'react';
import type { FormEvent } from 'react';
import { Columns3, Flag } from 'lucide-react';
import { useStore } from './store';
import { uid } from './model';
import type { Workspace } from './model';
import { Button, Field, Modal, Select } from './ui';
import { ColorPicker } from './ColorPicker';

type Column = Workspace['board']['columns'][number];
type Kind = 'columns' | 'priorities';
const noun = (kind: Kind) => kind === 'columns' ? 'statut' : 'priorité';

// Create or edit a status (board column) or a priority, from the ticket sheet or a right-click.
export function StatusEditor({ kind = 'columns', initial, insertAt, onClose, onSaved }: { kind?: Kind; initial?: { id: string; name: string; color: string; done?: boolean }; insertAt?: number; onClose: () => void; onSaved?: (id: string) => void }) {
  const { data, update, toast } = useStore();
  const list = data.board[kind], fresh = !initial;
  const [name, setName] = useState(initial?.name || ''), [color, setColor] = useState(initial?.color || data.board.colors[list.length % data.board.colors.length] || '#6586ff'), [done, setDone] = useState(!!initial?.done);
  const limit = kind === 'columns' ? 20 : 12;
  const save = (event: FormEvent) => {
    event.preventDefault(); event.stopPropagation();
    const clean = name.trim();
    if (!clean) return;
    if (fresh && list.length >= limit) { toast(`${limit} ${noun(kind)}s maximum`, true); return; }
    const id = initial?.id || uid();
    update(current => {
      const values = [...current.board[kind]] as Column[];
      const value = kind === 'columns' ? { id, name: clean.slice(0, 40), color, done } : { id, name: clean.slice(0, 40), color } as Column;
      if (fresh) values.splice(insertAt ?? values.length, 0, value as Column); else values.splice(values.findIndex(item => item.id === id), 1, value as Column);
      return { ...current, board: { ...current.board, [kind]: values } } as Workspace;
    });
    toast(fresh ? `${kind === 'columns' ? 'Statut' : 'Priorité'} « ${clean} » créé${kind === 'columns' ? '' : 'e'}` : 'Modifications enregistrées');
    onSaved?.(id); onClose();
  };
  return <Modal title={fresh ? (kind === 'columns' ? 'Nouveau statut' : 'Nouvelle priorité') : (kind === 'columns' ? 'Modifier le statut' : 'Modifier la priorité')} icon={kind === 'columns' ? <Columns3 size={16} /> : <Flag size={16} />} onClose={onClose}>
    <form className="status-editor" onSubmit={save}>
      <Field label="Nom"><input className="input" autoFocus required maxLength={40} value={name} onChange={event => setName(event.target.value)} placeholder={kind === 'columns' ? 'Ex. : À tester, En attente…' : 'Ex. : Urgente'} /></Field>
      <div className="status-editor-color"><span className="field-label">Couleur</span><ColorPicker label={`Couleur du ${noun(kind)}`} value={color} onChange={setColor} colors={data.board.colors} /></div>
      {kind === 'columns' && <label className="settings-switch-row"><span><strong>Statut « terminé »</strong><small>Les tickets ici comptent comme finis (progression, XP, projets).</small></span><input className="settings-switch" type="checkbox" role="switch" checked={done} onChange={event => setDone(event.target.checked)} /></label>}
      <div className="form-actions"><Button onClick={onClose}>Annuler</Button><Button type="submit" variant="primary" disabled={!name.trim()}>{fresh ? 'Créer' : 'Enregistrer'}</Button></div>
    </form>
  </Modal>;
}

// Delete a status: its tickets are moved to another status first, nothing is lost.
export function StatusRemoval({ column, onClose }: { column: Column; onClose: () => void }) {
  const { data, update, toast } = useStore();
  const others = data.board.columns.filter(item => item.id !== column.id), count = data.tickets.filter(ticket => ticket.status === column.id).length;
  const [destination, setDestination] = useState(others[0]?.id || '');
  const remove = () => {
    if (!destination) return;
    update(current => {
      if (current.board.columns.length <= 1 || !current.board.columns.some(item => item.id === destination)) return current;
      let order = Math.max(-1, ...current.tickets.filter(ticket => ticket.status === destination).map(ticket => ticket.order)) + 1;
      return { ...current, board: { ...current.board, columns: current.board.columns.filter(item => item.id !== column.id) }, tickets: current.tickets.map(ticket => ticket.status === column.id ? { ...ticket, status: destination, order: order++ } : ticket) };
    });
    toast(`Statut « ${column.name} » supprimé`); onClose();
  };
  return <Modal title={`Supprimer « ${column.name} » ?`} onClose={onClose}>
    {count ? <><p className="muted status-removal-copy">{count} ticket{count > 1 ? 's' : ''} {count > 1 ? 'seront déplacés' : 'sera déplacé'} vers :</p><Select label="Déplacer les tickets vers" value={destination} onChange={setDestination} options={others.map(item => ({ value: item.id, label: item.name, color: item.color }))} /></> : <p className="muted status-removal-copy">Ce statut est vide.</p>}
    <div className="form-actions"><Button onClick={onClose}>Annuler</Button><Button variant="danger" onClick={remove} disabled={!destination}>Supprimer le statut</Button></div>
  </Modal>;
}
