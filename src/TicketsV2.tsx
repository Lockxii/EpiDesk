import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import { DndContext, DragOverlay, KeyboardSensor, PointerSensor, closestCenter, pointerWithin, useDroppable, useSensor, useSensors } from '@dnd-kit/core';
import type { CollisionDetection, DragEndEvent, DragOverEvent, DragStartEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, horizontalListSortingStrategy, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { AlignLeft, ArrowLeft, ArrowRight, CalendarDays, Check, CheckCircle2, CheckSquare2, ChevronLeft, ChevronRight, Columns3, Copy, CopyPlus, Flag, GripVertical, Inbox, MessageSquare, Paperclip, Pencil, Plus, Search, Send, Settings2, Trash2, X } from 'lucide-react';
import { TicketAttachments } from './TicketAttachments';
import { removeAttachment } from './bridge';
import { useStore } from './store';
import { localDate, now, readableDate, ticketDone, ticketSchema, uid } from './model';
import type { Project, Ticket, Workspace } from './model';
import { Button, Confirm, Field, IconButton, Modal, Select, useContextMenu, useStable } from './ui';
import type { MenuEntry } from './ui';
import { BoardSettings } from './BoardSettings';
import { StatusEditor, StatusRemoval } from './StatusDialogs';
import { DatePicker } from './DatePicker';
import { ColorPicker } from './ColorPicker';
import './tickets-v2.css';

type Column = Workspace['board']['columns'][number];
type Board = Workspace['board'];
type CardSettings = Workspace['settings']['ticketCard'];
type Notify = (message: string, error?: boolean, action?: { label: string; run: () => void }) => void;
// Deleting keeps the ticket for a few seconds so it can be restored; its files are only removed once that delay has passed.
export function deleteTicket(ticket: Ticket, update: (change: (prev: Workspace) => Workspace) => void, toast: Notify, extraFiles: string[] = []) {
  const files = [...new Set([...ticket.attachments.filter(file => file.stored).map(file => file.stored), ...extraFiles])];
  update(current => ({ ...current, tickets: current.tickets.filter(item => item.id !== ticket.id) }));
  const cleanup = setTimeout(() => { for (const stored of files) void removeAttachment(stored); }, 8000);
  toast('Ticket supprimé', false, { label: 'Annuler', run: () => {
    clearTimeout(cleanup);
    update(current => {
      if (current.tickets.some(item => item.id === ticket.id) || current.tickets.length >= 15000) return current;
      const status = current.board.columns.some(column => column.id === ticket.status) ? ticket.status : current.board.columns[0].id;
      const priority = current.board.priorities.some(item => item.id === ticket.priority) ? ticket.priority : current.board.priorities[0].id;
      return { ...current, tickets: [...current.tickets, { ...ticket, status, priority, projectId: current.projects.some(project => project.id === ticket.projectId) ? ticket.projectId : '' }] };
    });
  } });
}
const sorted = (tickets: Ticket[], status: string) => tickets.filter(ticket => ticket.status === status).sort((a, b) => a.order - b.order);
const columnId = (status: string) => `column:${status}`;
const sortColumnId = (status: string) => `sort-column:${status}`;

function place(tickets: Ticket[], id: string, status: string, position: number) {
  const item = tickets.find(ticket => ticket.id === id);
  if (!item) return tickets;
  const target = sorted(tickets.filter(ticket => ticket.id !== id), status);
  target.splice(Math.max(0, Math.min(position, target.length)), 0, { ...item, status });
  const positions = new Map(target.map((ticket, order) => [ticket.id, { status, order }]));
  if (item.status !== status) sorted(tickets.filter(ticket => ticket.id !== id), item.status).forEach((ticket, order) => positions.set(ticket.id, { status: item.status, order }));
  return tickets.map(ticket => positions.has(ticket.id) ? { ...ticket, ...positions.get(ticket.id)! } : ticket);
}

const detectCollision: CollisionDetection = args => {
  const draggingColumn = args.active.data.current?.kind === 'column';
  const containers = args.droppableContainers.filter(container => draggingColumn ? container.data.current?.kind === 'column' : container.data.current?.kind !== 'column');
  const scoped = { ...args, droppableContainers: containers };
  if (draggingColumn) { const hits = pointerWithin(scoped); return hits.length ? hits.slice(0, 1) : closestCenter(scoped); }
  const inside = pointerWithin(scoped);
  if (inside.length) return [...inside.filter(hit => !String(hit.id).startsWith('column:')), ...inside.filter(hit => String(hit.id).startsWith('column:'))].slice(0, 1);
  return args.pointerCoordinates ? [] : closestCenter(scoped);
};

export function TicketsV2() {
  const { data, update, toast } = useStore();
  const { columns, priorities } = data.board;
  const [query, setQuery] = useState(''), [project, setProject] = useState('all'), [priority, setPriority] = useState('all');
  const [editor, setEditor] = useState<Ticket | null>(null), [quickAdd, setQuickAdd] = useState<string | null>(null);
  const [settings, setSettings] = useState<null | 'view' | 'add'>(null), [active, setActive] = useState<string | null>(null);
  const [draft, setDraft] = useState<Ticket[] | null>(null), draftRef = useRef<Ticket[] | null>(null);
  const board = useRef<HTMLDivElement>(null), [scroll, setScroll] = useState({ left: false, right: false });
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const tickets = draft || data.tickets;
  const projectMap = useMemo(() => new Map(data.projects.map(item => [item.id, item])), [data.projects]);
  const visible = useMemo(() => { const needle = query.toLocaleLowerCase('fr'); return tickets.filter(ticket => (project === 'all' || ticket.projectId === project) && (priority === 'all' || ticket.priority === priority) && (!needle || `${ticket.title} ${ticket.description} ${ticket.labels.join(' ')}`.toLocaleLowerCase('fr').includes(needle))); }, [tickets, project, priority, query]);
  const byColumn = useMemo(() => new Map(columns.map(column => [column.id, sorted(visible, column.id)])), [visible, columns]);
  const activeTicket = tickets.find(ticket => ticket.id === active), activeColumn = columns.find(column => sortColumnId(column.id) === active);
  const updateScroll = () => { const node = board.current; if (node) setScroll({ left: node.scrollLeft > 2, right: node.scrollLeft + node.clientWidth < node.scrollWidth - 2 }); };
  useEffect(() => { const node = board.current; if (!node) return; const observer = new ResizeObserver(updateScroll); observer.observe(node); updateScroll(); return () => observer.disconnect(); }, [columns.length]);
  useEffect(() => { if (priority !== 'all' && !priorities.some(item => item.id === priority)) setPriority('all'); }, [priority, priorities]);
  const setDragTickets = (items: Ticket[] | null) => { draftRef.current = items; setDraft(items); };
  const dragStart = ({ active: dragged }: DragStartEvent) => { setActive(String(dragged.id)); if (dragged.data.current?.kind !== 'column') setDragTickets(data.tickets); };
  const dragOver = ({ active: dragged, over }: DragOverEvent) => {
    if (dragged.data.current?.kind === 'column' || !over || dragged.id === over.id) return;
    const items = draftRef.current || data.tickets, item = items.find(ticket => ticket.id === dragged.id), destination = items.find(ticket => ticket.id === over.id);
    const status = destination?.status || columns.find(column => columnId(column.id) === over.id)?.id;
    if (!item || !status || item.status === status) return;
    const target = sorted(items, status), after = dragged.rect.current.translated ? dragged.rect.current.translated.top > over.rect.top + over.rect.height / 2 : false;
    const position = destination ? target.findIndex(ticket => ticket.id === destination.id) + Number(after) : target.length;
    setDragTickets(place(items, item.id, status, position));
  };
  const dragEnd = ({ active: dragged, over }: DragEndEvent) => {
    if (dragged.data.current?.kind === 'column') {
      if (over && dragged.id !== over.id) update(current => {
        const from = current.board.columns.findIndex(column => sortColumnId(column.id) === dragged.id), to = current.board.columns.findIndex(column => sortColumnId(column.id) === over.id);
        return from < 0 || to < 0 ? current : { ...current, board: { ...current.board, columns: arrayMove(current.board.columns, from, to) } };
      });
    } else {
      let items = draftRef.current || data.tickets;
      const item = items.find(ticket => ticket.id === dragged.id), destination = items.find(ticket => ticket.id === over?.id);
      const status = destination?.status || columns.find(column => columnId(column.id) === over?.id)?.id;
      if (over && item && status) {
        if (destination && destination.id !== item.id) {
          const target = sorted(items, status), from = target.findIndex(ticket => ticket.id === item.id), to = target.findIndex(ticket => ticket.id === destination.id);
          if (from >= 0) { const orders = new Map(arrayMove(target, from, to).map((ticket, order) => [ticket.id, order])); items = items.map(ticket => orders.has(ticket.id) ? { ...ticket, order: orders.get(ticket.id)! } : ticket); }
          else if (item.status !== status) items = place(items, item.id, status, to);
        } else if (String(over.id).startsWith('column:')) items = place(items, item.id, status, sorted(items, status).length);
        const changes = new Map(items.map(ticket => [ticket.id, { status: ticket.status, order: ticket.order }]));
        update(current => ({ ...current, tickets: current.tickets.map(ticket => changes.has(ticket.id) ? { ...ticket, ...changes.get(ticket.id)! } : ticket) }));
      }
    }
    setActive(null); setDragTickets(null);
  };
  const create = (status = columns[0].id) => setEditor({ id: uid(), title: '', description: '', projectId: project === 'all' ? '' : project, status, priority: priority === 'all' ? priorities.find(item => item.id === 'medium')?.id || priorities[0].id : priority, due: '', createdAt: now(), color: '', labels: [], order: sorted(data.tickets, status).length, checklist: [], comments: [], attachments: [] });
  const { open: openMenu, menu } = useContextMenu(), [deleting, setDeleting] = useState<Ticket | null>(null);
  const [statusEdit, setStatusEdit] = useState<{ initial?: Column; insertAt?: number } | null>(null), [statusRemove, setStatusRemove] = useState<Column | null>(null);
  const shiftColumn = (column: Column, delta: number) => update(current => { const values = [...current.board.columns], from = values.findIndex(item => item.id === column.id), to = from + delta; if (from < 0 || to < 0 || to >= values.length) return current; [values[from], values[to]] = [values[to], values[from]]; return { ...current, board: { ...current.board, columns: values } }; });
  const columnMenu = (column: Column, event: Parameters<typeof openMenu>[0]) => {
    const index = columns.findIndex(item => item.id === column.id), full = columns.length >= 20;
    openMenu(event, [
      { label: 'Nouveau ticket ici', icon: <Plus size={14} />, onSelect: () => create(column.id) },
      { label: 'Modifier le statut…', icon: <Pencil size={14} />, hint: 'nom, couleur', onSelect: () => setStatusEdit({ initial: column }) },
      { label: column.done ? 'Ne plus compter comme terminé' : 'Compter comme terminé', icon: <CheckCircle2 size={14} />, onSelect: () => update(current => ({ ...current, board: { ...current.board, columns: current.board.columns.map(item => item.id === column.id ? { ...item, done: !item.done } : item) } })) },
      'separator',
      { label: 'Nouveau statut à gauche', icon: <Columns3 size={14} />, disabled: full, onSelect: () => setStatusEdit({ insertAt: index }) },
      { label: 'Nouveau statut à droite', icon: <Columns3 size={14} />, disabled: full, onSelect: () => setStatusEdit({ insertAt: index + 1 }) },
      { label: 'Déplacer à gauche', icon: <ArrowLeft size={14} />, disabled: index === 0, onSelect: () => shiftColumn(column, -1) },
      { label: 'Déplacer à droite', icon: <ArrowRight size={14} />, disabled: index === columns.length - 1, onSelect: () => shiftColumn(column, 1) },
      'separator',
      { label: 'Supprimer le statut…', icon: <Trash2 size={14} />, danger: true, disabled: columns.length <= 1, onSelect: () => setStatusRemove(column) },
    ]);
  };
  const moveTo = (ticket: Ticket, status: string, position?: number) => update(current => ({ ...current, tickets: place(current.tickets.map(item => item.id === ticket.id ? { ...item, status } : item), ticket.id, status, position ?? sorted(current.tickets.filter(item => item.id !== ticket.id), status).length) }));
  const duplicate = (ticket: Ticket) => {
    if (data.tickets.length >= 15000) { toast('Limite de tickets atteinte', true); return; }
    const copy: Ticket = { ...ticket, id: uid(), title: `${ticket.title} (copie)`.slice(0, 200), createdAt: now(), comments: [], checklist: ticket.checklist.map(task => ({ ...task, id: uid() })), attachments: ticket.attachments.filter(file => !file.stored).map(file => ({ ...file, id: uid() })) };
    update(current => { const position = sorted(current.tickets, ticket.status).findIndex(item => item.id === ticket.id) + 1; return { ...current, tickets: place([...current.tickets, copy], copy.id, ticket.status, position) }; });
    toast('Ticket dupliqué');
  };
  const remove = (ticket: Ticket) => deleteTicket(ticket, update, toast);
  const toggleDone = (ticket: Ticket) => {
    const completed = ticketDone(ticket, data), target = completed ? columns.find(column => !column.done) : columns.find(column => column.done);
    if (!target) { toast(completed ? 'Aucun statut ouvert disponible' : 'Aucun statut « terminé » : clic droit sur une colonne → « Compter comme terminé »', true); return; }
    update(current => ({ ...current, tickets: place(current.tickets.map(item => item.id === ticket.id ? { ...item, status: target.id } : item), ticket.id, target.id, completed ? 0 : sorted(current.tickets.filter(item => item.id !== ticket.id), target.id).length) }));
    toast(completed ? `Ticket rouvert dans « ${target.name} »` : 'Ticket terminé');
  };
  const cardMenu = (ticket: Ticket, event: Parameters<typeof openMenu>[0]) => {
    const done = ticketDone(ticket, data), target = done ? columns.find(column => !column.done) : columns.find(column => column.done);
    const items: MenuEntry[] = [
      { label: 'Ouvrir', icon: <Pencil size={14} />, hint: 'Entrée', onSelect: () => setEditor(ticket) },
      { label: done ? 'Rouvrir' : 'Marquer comme terminé', icon: <Check size={14} />, disabled: !target, onSelect: () => { if (target) { moveTo(ticket, target.id, done ? 0 : undefined); toast(done ? 'Ticket rouvert' : 'Ticket terminé'); } } },
      { label: 'Dupliquer', icon: <CopyPlus size={14} />, onSelect: () => duplicate(ticket) },
      { label: 'Copier le titre', icon: <Copy size={14} />, onSelect: () => { void navigator.clipboard.writeText(ticket.title).then(() => toast('Titre copié')).catch(() => toast('Copie impossible', true)); } },
      'separator', { heading: 'Déplacer vers' },
      ...columns.map(column => ({ label: column.name, checked: ticket.status === column.id, icon: <i className="context-menu-dot" style={{ background: column.color }} />, onSelect: () => { if (ticket.status !== column.id) moveTo(ticket, column.id); } })),
      'separator', { heading: 'Priorité' },
      ...priorities.map(item => ({ label: item.name, checked: ticket.priority === item.id, icon: <Flag size={13} color={item.color} fill={item.color} />, onSelect: () => update(current => ({ ...current, tickets: current.tickets.map(entry => entry.id === ticket.id ? { ...entry, priority: item.id } : entry) })) })),
      'separator',
      { label: 'Supprimer…', icon: <Trash2 size={14} />, danger: true, hint: 'Suppr', onSelect: () => setDeleting(ticket) },
    ];
    openMenu(event, items);
  };
  const addQuick = (status: string, title: string) => {
    if (data.tickets.length >= 15000) { toast('Limite de tickets atteinte', true); return; }
    const ticket = ticketSchema.parse({ id: uid(), title: title.trim(), description: '', projectId: project === 'all' ? '' : project, status, priority: priority === 'all' ? priorities.find(item => item.id === 'medium')?.id || priorities[0].id : priority, due: '', createdAt: now(), order: sorted(data.tickets, status).length });
    update(current => ({ ...current, tickets: [...current.tickets, ticket] }));
  };
  // Stable handlers: a card only re-renders when its own ticket changes.
  const stableMenu = useStable(cardMenu), stableColumnMenu = useStable(columnMenu), stableToggle = useStable(toggleDone), stableAdd = useStable(addQuick), closeQuick = useStable(() => setQuickAdd(null));
  const filtered = !!query || project !== 'all' || priority !== 'all';
  return <section className="tb-page">
    <div className="tb-heading"><div><h1>Tickets</h1><span className="tb-total">{data.tickets.length}</span></div><div><IconButton label="Personnaliser le tableau" onClick={() => setSettings('view')}><Settings2 size={18} /></IconButton><Button variant="primary" onClick={() => create()}><Plus size={17} />Nouveau ticket</Button></div></div>
    <div className="tb-toolbar"><div className="tb-search"><Search size={17} /><input aria-label="Rechercher des tickets" placeholder="Rechercher un ticket" value={query} onChange={event => setQuery(event.target.value)} />{query && <IconButton label="Effacer la recherche" onClick={() => setQuery('')}><X size={14} /></IconButton>}</div><Select label="Filtrer par projet" value={project} onChange={setProject} options={[{ value: 'all', label: 'Tous les projets' }, { value: '', label: 'Sans projet' }, ...data.projects.map(item => ({ value: item.id, label: item.name, color: item.color }))]} /><Select label="Filtrer par priorité" value={priority} onChange={setPriority} options={[{ value: 'all', label: 'Toutes les priorités' }, ...priorities.map(item => ({ value: item.id, label: item.name, color: item.color }))]} />{(query || project !== 'all' || priority !== 'all') && <button className="tb-reset" onClick={() => { setQuery(''); setProject('all'); setPriority('all'); }}>Réinitialiser</button>}<div className="tb-board-controls"><IconButton label="Statuts précédents" disabled={!scroll.left} onClick={() => board.current?.scrollBy({ left: -(board.current.clientWidth * .7), behavior: data.settings.reduceMotion ? 'instant' : 'smooth' })}><ChevronLeft size={17} /></IconButton><IconButton label="Statuts suivants" disabled={!scroll.right} onClick={() => board.current?.scrollBy({ left: board.current.clientWidth * .7, behavior: data.settings.reduceMotion ? 'instant' : 'smooth' })}><ChevronRight size={17} /></IconButton></div></div>
    <DndContext sensors={sensors} collisionDetection={detectCollision} onDragStart={dragStart} onDragOver={dragOver} onDragEnd={dragEnd} onDragCancel={() => { setActive(null); setDragTickets(null); }} accessibility={{ screenReaderInstructions: { draggable: 'Espace pour saisir, flèches pour déplacer, Espace pour déposer, Échap pour annuler. Les paramètres permettent aussi de changer l’ordre.' }, announcements: { onDragStart: () => 'Déplacement commencé.', onDragOver: ({ over }) => over ? 'Nouvelle position.' : 'Hors du tableau.', onDragEnd: ({ over }) => over ? 'Déplacement terminé.' : 'Déplacement annulé.', onDragCancel: () => 'Déplacement annulé.' } }}>
      <div ref={board} onScroll={updateScroll} className={`tb-board ${active ? 'is-dragging' : ''}`} aria-label="Tableau des tickets" tabIndex={0}>
        <SortableContext items={columns.map(column => sortColumnId(column.id))} strategy={horizontalListSortingStrategy}>{columns.map(column => <TicketColumn key={column.id} column={column} tickets={byColumn.get(column.id) || []} projects={projectMap} board={data.board} show={data.settings.ticketCard} onEdit={setEditor} quick={quickAdd === column.id} onQuick={setQuickAdd} onCloseQuick={closeQuick} onAdd={stableAdd} filtered={filtered} onMenu={stableMenu} onDelete={setDeleting} onToggle={stableToggle} onColumnMenu={stableColumnMenu} />)}</SortableContext><button className="tb-add-column" onClick={() => setSettings('add')} disabled={columns.length >= 20}><Plus size={16} />Statut</button>
      </div>
      <DragOverlay dropAnimation={{ duration: data.settings.reduceMotion ? 0 : 220, easing: 'cubic-bezier(.2,.8,.2,1)' }}>{activeTicket ? <div className="tb-drag-overlay"><CardContent ticket={activeTicket} project={projectMap.get(activeTicket.projectId)} board={data.board} show={data.settings.ticketCard} /></div> : activeColumn ? <div className="tb-column-overlay"><i style={{ background: activeColumn.color }} />{activeColumn.name}</div> : null}</DragOverlay>
    </DndContext>
    {editor && <TicketDetails key={editor.id} item={editor} onClose={() => setEditor(null)} />}{menu}{statusEdit && <StatusEditor initial={statusEdit.initial} insertAt={statusEdit.insertAt} onClose={() => setStatusEdit(null)} />}{statusRemove && <StatusRemoval column={statusRemove} onClose={() => setStatusRemove(null)} />}{deleting && <Confirm title="Supprimer ce ticket ?" onClose={() => setDeleting(null)} onConfirm={() => { remove(deleting); setDeleting(null); }}>« {deleting.title} »{deleting.attachments.some(file => file.stored) ? ' et ses fichiers joints' : ''} seront supprimés.</Confirm>}{settings && <Modal title="Personnaliser le tableau" wide onClose={() => setSettings(null)}><BoardSettings autoAdd={settings === 'add'} /></Modal>}
  </section>;
}

type CardMenu = (ticket: Ticket, event: { preventDefault: () => void; stopPropagation?: () => void; clientX: number; clientY: number; currentTarget: EventTarget }) => void;
const TicketColumn = memo(function TicketColumn({ column, tickets, projects, board, show, onEdit, quick, onQuick, onCloseQuick, onAdd, filtered, onMenu, onDelete, onToggle, onColumnMenu }: { column: Column; tickets: Ticket[]; projects: Map<string, Project>; board: Board; show: CardSettings; onEdit: (ticket: Ticket) => void; quick: boolean; onQuick: (status: string) => void; onCloseQuick: () => void; onAdd: (status: string, title: string) => void; filtered: boolean; onMenu: CardMenu; onDelete: (ticket: Ticket) => void; onToggle: (ticket: Ticket) => void; onColumnMenu: (column: Column, event: Parameters<CardMenu>[1]) => void }) {
  const sortable = useSortable({ id: sortColumnId(column.id), data: { kind: 'column' } });
  const { setNodeRef, isOver } = useDroppable({ id: columnId(column.id), data: { kind: 'card-zone', status: column.id } });
  return <section ref={sortable.setNodeRef} className={`tb-column ${isOver ? 'is-over' : ''} ${sortable.isDragging ? 'is-column-source' : ''}`} aria-label={column.name} data-testid={`ticket-column-${column.id}`} onContextMenu={event => onColumnMenu(column, event)} style={{ '--column-color': column.color, transform: CSS.Transform.toString(sortable.transform), transition: sortable.transition } as CSSProperties}>
    <header className="tb-column-head"><button className="tb-column-grip" ref={sortable.setActivatorNodeRef} {...sortable.attributes} {...sortable.listeners} aria-label={`Déplacer le statut ${column.name}`}><GripVertical size={14} /></button><span className="tb-status-dot" /><h2>{column.name}</h2><span className="tb-column-count">{tickets.length}</span><IconButton label={`Ajouter un ticket : ${column.name}`} onClick={() => onQuick(column.id)}><Plus size={16} /></IconButton></header>
    <div ref={setNodeRef} className="tb-card-list" data-testid={`ticket-drop-${column.id}`}><SortableContext items={tickets.map(ticket => ticket.id)} strategy={verticalListSortingStrategy}>{tickets.map(ticket => <SortableCard key={ticket.id} ticket={ticket} project={projects.get(ticket.projectId)} board={board} show={show} onEdit={onEdit} onMenu={onMenu} onDelete={onDelete} onToggle={onToggle} />)}</SortableContext>{!tickets.length && <div className="tb-empty-list"><Inbox size={18} /><span>{filtered ? 'Aucun résultat' : 'Dépose un ticket ici'}</span></div>}</div>
    {quick ? <QuickAdd onAdd={title => onAdd(column.id, title)} onClose={onCloseQuick} /> : <button className="tb-add-card" onClick={() => onQuick(column.id)}><Plus size={15} />Ajouter un ticket</button>}
  </section>;
});

const SortableCard = memo(function SortableCard({ ticket, project, board, show, onEdit, onMenu, onDelete, onToggle }: { ticket: Ticket; project?: Project; board: Board; show: CardSettings; onEdit: (ticket: Ticket) => void; onMenu: CardMenu; onDelete: (ticket: Ticket) => void; onToggle: (ticket: Ticket) => void }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: ticket.id, data: { kind: 'card' } });
  const completed = ticketDone(ticket, { board }), priority = board.priorities.find(item => item.id === ticket.priority);
  return <article ref={setNodeRef} className={`tb-card ${isDragging ? 'is-drag-source' : ''} ${completed ? 'is-done' : ''}`} data-testid={`ticket-card-${ticket.id}`} style={{ transform: CSS.Transform.toString(transform), transition, '--priority-color': priority?.color || 'transparent' } as CSSProperties} onPointerDown={event => listeners?.onPointerDown(event)} onContextMenu={event => onMenu(ticket, event)} onKeyDown={event => { if (event.key === 'Delete' && event.target === event.currentTarget.querySelector('.tb-card-open')) { event.preventDefault(); onDelete(ticket); } }}><button className="tb-card-open" onClick={() => onEdit(ticket)} aria-label={`Ouvrir ${ticket.title}`}><CardContent ticket={ticket} project={project} board={board} show={show} /></button><button ref={setActivatorNodeRef} className="tb-drag-handle" {...attributes} {...listeners} onPointerDown={event => { event.stopPropagation(); listeners?.onPointerDown(event); }} aria-label={`Déplacer ${ticket.title}`} title="Déplacer"><GripVertical size={15} /></button><button type="button" className={`tb-card-complete ${completed ? 'is-done' : ''}`} aria-label={completed ? `Rouvrir le ticket ${ticket.title}` : `Marquer comme terminé : ${ticket.title}`} title={completed ? 'Rouvrir' : 'Terminer'} onPointerDown={event => event.stopPropagation()} onClick={() => onToggle(ticket)}><Check size={12} /></button></article>;
});

function CardContent({ ticket, project, board, show }: { ticket: Ticket; project?: Project; board: Board; show: CardSettings }) {
  const done = ticket.checklist.filter(task => task.done).length, completed = ticketDone(ticket, { board }), priority = board.priorities.find(item => item.id === ticket.priority);
  const today = localDate(), overdue = !!ticket.due && ticket.due < today && !completed;
  const tomorrow = (() => { const date = new Date(`${today}T12:00:00`); date.setDate(date.getDate() + 1); return localDate(date); })();
  const dueLabel = !ticket.due ? '' : completed ? readableDate(ticket.due) : ticket.due === today ? 'Aujourd’hui' : ticket.due === tomorrow ? 'Demain' : overdue ? `En retard · ${readableDate(ticket.due)}` : readableDate(ticket.due);
  const excerpt = show.description && ticket.description.trim() ? ticket.description.trim().slice(0, 160) : '';
  return <div className="tb-card-content">{ticket.color && <div className="tb-card-cover" style={{ background: ticket.color }} />}<h3>{ticket.title}</h3>{show.labels && !!ticket.labels.length && <div className="tb-labels">{ticket.labels.map((label, index) => <span className={`tb-label tb-label-${index % 5}`} key={label}>{label}</span>)}</div>}{excerpt && <p className="tb-card-excerpt">{excerpt}</p>}{show.project && project && <div className="tb-card-project" title={project.name}><i style={{ background: project.color }} /><span>{project.name}</span></div>}<div className="tb-card-footer">{show.priority && priority && <span className="tb-card-priority" style={{ '--priority-color': priority.color } as CSSProperties} title={`Priorité ${priority.name.toLocaleLowerCase('fr')}`} aria-label={`Priorité ${priority.name}`}><Flag size={12} fill="currentColor" /></span>}{show.counts && <>{ticket.due && <span className={`tb-date ${overdue ? 'is-late' : ''} ${completed ? 'is-done' : ''} ${!completed && (ticket.due === today || ticket.due === tomorrow) ? 'is-soon' : ''}`}><CalendarDays size={12} />{dueLabel}</span>}{!!ticket.checklist.length && <span className={done === ticket.checklist.length ? 'is-complete' : ''} aria-label={`${done} sur ${ticket.checklist.length} tâches terminées`}><CheckSquare2 size={13} />{done}/{ticket.checklist.length}</span>}{!excerpt && ticket.description && <span title="Description"><AlignLeft size={13} /></span>}{!!ticket.comments.length && <span title="Commentaires"><MessageSquare size={12} />{ticket.comments.length}</span>}{!!ticket.attachments.length && <span title="Pièces jointes"><Paperclip size={12} />{ticket.attachments.length}</span>}</>}</div>{show.counts && !!ticket.checklist.length && <div className="tb-card-progress" aria-hidden="true"><span style={{ width: `${done / ticket.checklist.length * 100}%` }} /></div>}</div>;
}

function QuickAdd({ onAdd, onClose }: { onAdd: (title: string) => void; onClose: () => void }) {
  const [title, setTitle] = useState(''), input = useRef<HTMLTextAreaElement>(null);
  const submit = () => { if (!title.trim()) return; onAdd(title); setTitle(''); input.current?.focus(); };
  return <form className="tb-quick-add" onSubmit={event => { event.preventDefault(); submit(); }}><textarea ref={input} autoFocus aria-label="Titre du ticket" placeholder="Titre du ticket…" value={title} maxLength={200} onChange={event => setTitle(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); submit(); } if (event.key === 'Escape') { event.preventDefault(); onClose(); } }} /><div><small className="tb-quick-hint">Entrée pour ajouter · Échap pour fermer</small><Button variant="primary" type="submit" disabled={!title.trim()}>Ajouter</Button><IconButton label="Annuler l’ajout" onClick={onClose}><X size={17} /></IconButton></div></form>;
}

export function TicketDetails({ item, projectId = '', onClose }: { item?: Ticket; projectId?: string; onClose: () => void }) {
  const { data, update, toast } = useStore();
  const [form, setForm] = useState<Ticket>(() => item ? { ...item, checklist: item.checklist.map(task => ({ ...task })), comments: [...item.comments], attachments: [...item.attachments] } : { id: uid(), title: '', description: '', projectId, status: data.board.columns[0].id, priority: data.board.priorities.find(value => value.id === 'medium')?.id || data.board.priorities[0].id, due: '', createdAt: now(), color: '', labels: [], order: 0, checklist: [], comments: [], attachments: [] });
  const [labelText, setLabelText] = useState(''), [taskText, setTaskText] = useState(''), [commentText, setCommentText] = useState('');
  const [editingComment, setEditingComment] = useState<string | null>(null), [commentDraft, setCommentDraft] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false), [error, setError] = useState(''), [tab, setTab] = useState<'details' | 'comments'>('details');
  const addedFiles = useRef<string[]>([]), committed = useRef(false), [creating, setCreating] = useState<'columns' | 'priorities' | null>(null);
  useEffect(() => () => { if (!committed.current) addedFiles.current.forEach(stored => void removeAttachment(stored)); }, []);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const exists = data.tickets.some(ticket => ticket.id === form.id);
  const [position, setPosition] = useState(String(item && exists ? Math.max(0, sorted(data.tickets, item.status).findIndex(ticket => ticket.id === item.id)) : sorted(data.tickets, form.status).length));
  const others = sorted(data.tickets.filter(ticket => ticket.id !== form.id), form.status);
  const completed = form.checklist.filter(task => task.done).length;
  const patch = (change: Partial<Ticket>) => setForm(previous => ({ ...previous, ...change }));
  useEffect(() => { const title = titleRef.current; if (title) { title.style.height = '0px'; title.style.height = `${Math.min(94, Math.max(42, title.scrollHeight))}px`; } }, [form.title]);
  const addLabel = () => { const label = labelText.trim(); if (label && !form.labels.includes(label) && form.labels.length < 12) { patch({ labels: [...form.labels, label] }); setLabelText(''); } };
  const addTask = () => { if (taskText.trim() && form.checklist.length < 100) { patch({ checklist: [...form.checklist, { id: uid(), text: taskText.trim(), done: false }] }); setTaskText(''); } };
  const commitComments = (comments: Ticket['comments']) => { patch({ comments }); if (exists) update(current => ({ ...current, tickets: current.tickets.map(ticket => ticket.id === form.id ? { ...ticket, comments } : ticket) })); };
  const addComment = () => { if (!commentText.trim() || form.comments.length >= 500) return; commitComments([...form.comments, { id: uid(), body: commentText.trim(), author: data.profile.name || data.profile.handle || 'Moi', at: now() }]); setCommentText(''); };
  const save = (event: FormEvent) => {
    event.preventDefault();
    const result = ticketSchema.safeParse({ ...form, title: form.title.trim() });
    if (!result.success) { setError(result.error.issues[0]?.message || 'Vérifie les champs.'); return; }
    if (!data.board.columns.some(value => value.id === form.status) || !data.board.priorities.some(priority => priority.id === form.priority)) { setError('Choisis un état et une priorité disponibles.'); return; }
    if (!exists && data.tickets.length >= 15000) { setError('Limite de tickets atteinte'); return; }
    committed.current = true;
    for (const old of item?.attachments || []) if (old.stored && !form.attachments.some(next => next.id === old.id)) void removeAttachment(old.stored);
    update(current => { const combined = current.tickets.some(ticket => ticket.id === form.id) ? current.tickets.map(ticket => ticket.id === form.id ? result.data : ticket) : [...current.tickets, result.data]; return { ...current, tickets: place(combined, form.id, result.data.status, Number(position)) }; });
    onClose();
  };
  const checklistBlock = <section className="tb-sheet-section">
    <div className="tb-section-title"><h3><CheckSquare2 size={14} />Checklist</h3>{!!form.checklist.length && <span>{completed} sur {form.checklist.length}</span>}</div>
    {!!form.checklist.length && <div className="tb-check-progress"><span style={{ width: `${completed / form.checklist.length * 100}%` }} /></div>}
    <div className="tb-checklist">{form.checklist.map(task => <div key={task.id} className={task.done ? 'is-checked' : ''}><input type="checkbox" aria-label={`Terminer ${task.text}`} checked={task.done} onChange={event => patch({ checklist: form.checklist.map(value => value.id === task.id ? { ...value, done: event.target.checked } : value) })} /><input className="tb-check-title" aria-label="Modifier une tâche" maxLength={300} value={task.text} onChange={event => patch({ checklist: form.checklist.map(value => value.id === task.id ? { ...value, text: event.target.value } : value) })} /><IconButton label={`Supprimer la tâche ${task.text}`} onClick={() => patch({ checklist: form.checklist.filter(value => value.id !== task.id) })}><X size={14} /></IconButton></div>)}</div>
    <div className="tb-inline-add tb-task-add"><Plus size={14} /><input id="ticket-task-input" aria-label="Checklist" className="input" placeholder="Ajouter une tâche" value={taskText} maxLength={300} disabled={form.checklist.length >= 100} onChange={event => setTaskText(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); addTask(); } }} /><IconButton label="Ajouter la tâche" disabled={!taskText.trim() || form.checklist.length >= 100} onClick={addTask}><Check size={15} /></IconButton></div>
  </section>;
  const filesBlock = <section className="tb-sheet-section tb-attachments"><div className="tb-section-title"><h3><Paperclip size={14} />Fichiers et liens</h3>{!!form.attachments.length && <span>{form.attachments.length}</span>}</div><TicketAttachments value={form.attachments} onChange={attachments => patch({ attachments })} onAdded={stored => { addedFiles.current.push(...stored); }} /></section>;
  const commentsBlock = <section className="tb-sheet-section tb-comments">
    <div className="tb-comment-compose-row"><div className="tb-comment-avatar">{(data.profile.name || data.profile.handle || 'M').slice(0, 1).toUpperCase()}</div><div className="tb-comment-compose"><textarea className="textarea" rows={2} aria-label="Nouveau commentaire" placeholder="Ajouter un commentaire…" maxLength={5000} value={commentText} onChange={event => setCommentText(event.target.value)} onKeyDown={event => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); addComment(); } }} /><Button onClick={addComment} disabled={!commentText.trim() || form.comments.length >= 500}><Send size={13} />Publier</Button></div></div>
    <div className="tb-comment-list">{form.comments.slice().reverse().map(comment => <article className="tb-comment" key={comment.id}><div className="tb-comment-avatar">{comment.author.slice(0, 1).toUpperCase()}</div><div className="tb-comment-body"><div className="tb-comment-heading"><strong>{comment.author}</strong><time dateTime={comment.at}>{new Date(comment.at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</time></div>{editingComment === comment.id ? <><textarea aria-label="Modifier le commentaire" className="textarea" maxLength={5000} value={commentDraft} onChange={event => setCommentDraft(event.target.value)} /><div className="tb-comment-edit-actions"><Button onClick={() => setEditingComment(null)}>Annuler</Button><Button disabled={!commentDraft.trim()} onClick={() => { commitComments(form.comments.map(value => value.id === comment.id ? { ...value, body: commentDraft.trim() } : value)); setEditingComment(null); }}>Enregistrer le commentaire</Button></div></> : <p>{comment.body}</p>}</div><div className="tb-comment-actions"><IconButton label={`Modifier le commentaire de ${comment.author}`} onClick={() => { setEditingComment(comment.id); setCommentDraft(comment.body); }}><Pencil size={12} /></IconButton><IconButton label={`Supprimer le commentaire de ${comment.author}`} onClick={() => commitComments(form.comments.filter(value => value.id !== comment.id))}><Trash2 size={12} /></IconButton></div></article>)}{!form.comments.length && <p className="tb-sheet-empty">Aucun commentaire pour l’instant.</p>}</div>
  </section>;
  return <><Modal title={exists ? 'Modifier le ticket' : 'Nouveau ticket'} onClose={onClose} wide><form className={`tb-detail tb-detail-v4 tb-sheet ${exists ? 'is-existing' : 'is-new'} ${form.color ? 'has-color' : ''}`} style={{ '--card-color': form.color || 'transparent' } as CSSProperties} onSubmit={save}>
    <div className="tb-detail-heading">
      <textarea ref={titleRef} className="tb-title-input" aria-label="Titre" autoFocus required rows={1} maxLength={200} value={form.title} onChange={event => patch({ title: event.target.value })} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); if (event.ctrlKey || event.metaKey) event.currentTarget.form?.requestSubmit(); } }} placeholder="Nom du ticket" />
    </div>
    {exists && <div className="tb-detail-tabs" role="tablist" aria-label="Contenu du ticket"><button type="button" role="tab" aria-selected={tab === 'details'} onClick={() => setTab('details')}><AlignLeft size={14} />Détails{!!(form.checklist.length + form.attachments.length) && <span>{form.checklist.length + form.attachments.length}</span>}</button><button type="button" role="tab" aria-selected={tab === 'comments'} onClick={() => setTab('comments')}><MessageSquare size={14} />Commentaires{!!form.comments.length && <span>{form.comments.length}</span>}</button></div>}
    <div className="tb-detail-workspace">
      <div className="tb-detail-content" role={exists ? 'tabpanel' : undefined}>
        {tab === 'comments' && exists ? commentsBlock : <>
          <div className="tb-sheet-grid" aria-label="Propriétés du ticket">
            <Field label="Statut"><Select value={form.status} options={[...data.board.columns.map(value => ({ value: value.id, label: value.name, color: value.color })), ...(data.board.columns.length < 20 ? [{ value: '__new', label: '+ Nouveau statut…' }] : [])]} onChange={status => { if (status === '__new') { setCreating('columns'); return; } patch({ status }); setPosition(String(sorted(data.tickets.filter(ticket => ticket.id !== form.id), status).length)); }} /></Field>
            <Field label="Priorité"><Select value={form.priority} options={[...data.board.priorities.map(priority => ({ value: priority.id, label: priority.name, color: priority.color })), ...(data.board.priorities.length < 12 ? [{ value: '__new', label: '+ Nouvelle priorité…' }] : [])]} onChange={value => { if (value === '__new') { setCreating('priorities'); return; } patch({ priority: value }); }} /></Field>
            <Field label="Projet"><Select value={form.projectId} options={[{ value: '', label: 'Sans projet' }, ...data.projects.map(project => ({ value: project.id, label: project.name, color: project.color }))]} onChange={value => patch({ projectId: value })} /></Field>
            <Field label="Échéance"><DatePicker label="Échéance" value={form.due} onChange={due => patch({ due })} /></Field>
            <Field label="Position"><Select value={position} options={Array.from({ length: others.length + 1 }, (_, index) => ({ value: String(index), label: index === 0 ? 'En premier' : index === others.length ? 'En dernier' : `Après ${others[index - 1].title}` }))} onChange={setPosition} /></Field>
            <div className="field tb-sheet-color"><span className="field-label">Couleur</span><ColorPicker value={form.color} onChange={color => patch({ color })} colors={data.board.colors} label="Couleur du ticket" allowNone compact /></div>
          </div>
          <Field label="Description"><textarea className="textarea tb-description" rows={3} maxLength={5000} placeholder="Ajouter une description, un lien ou une idée…" value={form.description} onChange={event => patch({ description: event.target.value })} /></Field>
          <section className="tb-sheet-section tb-sheet-labels"><div className="tb-section-title"><label htmlFor="ticket-label-input">Étiquettes</label>{!!form.labels.length && <span>{form.labels.length}/12</span>}</div><div className="tb-sheet-label-row">{form.labels.map((label, index) => <span key={label} className={`tb-label tb-label-${index % 5}`}>{label}<button type="button" aria-label={`Retirer l’étiquette ${label}`} onClick={() => patch({ labels: form.labels.filter(value => value !== label) })}><X size={11} /></button></span>)}<div className="tb-inline-add tb-label-add"><input id="ticket-label-input" className="input" placeholder="Ajouter…" value={labelText} maxLength={40} disabled={form.labels.length >= 12} onChange={event => setLabelText(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); addLabel(); } }} /><IconButton label="Ajouter l’étiquette" disabled={!labelText.trim() || form.labels.length >= 12} onClick={addLabel}><Plus size={14} /></IconButton></div></div></section>
          {checklistBlock}
          {filesBlock}
        </>}
      </div>
    </div>
    <div className="tb-detail-actions">{exists ? <IconButton className="tb-delete" label="Supprimer le ticket" onClick={() => setConfirmDelete(true)}><Trash2 size={16} /></IconButton> : <small className="tb-sheet-hint">Ctrl + Entrée pour créer</small>}{error && <p className="tb-error" role="alert">{error}</p>}<div><Button onClick={onClose}>Annuler</Button><Button type="submit" variant="primary" disabled={!form.title.trim()}>{exists ? 'Enregistrer' : 'Créer le ticket'}</Button></div></div>
  </form></Modal>{creating && <StatusEditor kind={creating} onClose={() => setCreating(null)} onSaved={id => { if (creating === 'columns') { patch({ status: id }); setPosition('0'); } else patch({ priority: id }); }} />}{confirmDelete && <Confirm title="Supprimer ce ticket ?" onClose={() => setConfirmDelete(false)} onConfirm={() => { committed.current = true; const saved = data.tickets.find(ticket => ticket.id === form.id); if (saved) deleteTicket(saved, update, toast, addedFiles.current); else for (const stored of addedFiles.current) void removeAttachment(stored); onClose(); }}>{form.title}</Confirm>}</>;
}