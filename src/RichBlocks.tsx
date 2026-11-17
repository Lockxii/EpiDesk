// What an answer shows besides its text: the checklist an agent wrote (ticked here), cards, revision cards, charts and images.
// Each block comes from a tool (see rich.ts) and is kept with the action that made it. Images are read from the disk by the
// desktop side and shown as data addresses: the window itself never loads anything from the web.
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { BellRing, BookOpen, ChevronLeft, ChevronRight, Copy, ImageOff, Lightbulb, ListChecks, Quote, RotateCcw, StickyNote, TriangleAlert } from 'lucide-react';
import { runAgentAction } from './agent-actions';
import { agentImage, agentOpen, errorText } from './bridge';
import { ChecklistProgress, ChecklistSteps, checklistProgress } from './Checklist';
import { describeMoment } from './model';
import type { Step } from './model';
import { readBlock, svgAddress } from './rich';
import type { CardKind, ImageRef, RichBlock } from './rich';
import { useStore } from './store';

const PICTURE = /\.(svg|png|jpe?g|gif|webp)$/i;
const pictures = new Map<string, Promise<string>>();
/** The address of an image kept on this computer; read once, then remembered while the app runs. */
function usePicture(image?: ImageRef) {
  const [state, setState] = useState<{ src?: string; failed?: boolean }>({});
  useEffect(() => {
    if (!image) return;
    let alive = true;
    const key = `${image.root}|${image.path}`;
    let task = pictures.get(key);
    if (!task) { task = agentImage(image.root, image.path); pictures.set(key, task); task.catch(() => { pictures.delete(key); }); if (pictures.size > 60) pictures.delete(pictures.keys().next().value!); }
    task.then(src => { if (alive) setState({ src }); }, () => { if (alive) setState({ failed: true }); });
    return () => { alive = false; };
  }, [image?.root, image?.path]);
  return state;
}
function Picture({ image, title, className = '' }: { image: ImageRef; title: string; className?: string }) {
  const { toast } = useStore(), { src, failed } = usePicture(image);
  const open = () => { void agentOpen(image.root, image.path).catch(error => toast(errorText(error), true)); };
  return <figure className={`rich-picture ${className}`}>
    {src ? <button type="button" className="rich-picture-frame" onClick={open} title="Ouvrir l’image" aria-label={`Ouvrir l’image : ${title}`}><img src={src} alt={title} /></button>
      : <div className={`rich-picture-frame is-empty ${failed ? 'is-failed' : ''}`}>{failed && <><ImageOff size={18} /><span>{image.path}</span></>}</div>}
    {image.credit && <figcaption>{image.credit}</figcaption>}
  </figure>;
}

function PlanBlock({ block }: { block: Extract<RichBlock, { type: 'plan' }> }) {
  const { data } = useStore(), list = data.checklists.find(item => item.id === block.id);
  const progress = list ? checklistProgress(list) : { done: 0, total: block.steps.length, complete: false };
  return <section className={`rich-block rich-plan ${progress.complete ? 'is-complete' : ''}`} aria-label={`Checklist : ${block.title}`}>
    {block.image && <Picture image={block.image} title={block.title} className="is-banner" />}
    <header><span className="rich-kind"><ListChecks size={13} />Checklist</span><h4>{list?.title ?? block.title}</h4><ChecklistProgress done={progress.done} total={progress.total} /></header>
    {list ? <ChecklistSteps list={list} /> : <ul className="checklist-steps is-static">{block.steps.map((step, index) => <li key={index}><span className="checklist-box" aria-hidden="true" /><span className="checklist-text">{step.text}</span></li>)}</ul>}
    <footer>{list ? <>
      <span>{progress.complete ? 'Tout est validé.' : 'Coche les étapes au fur et à mesure.'}{list.remindAt && !progress.complete && <em><BellRing size={11} />Rappel {describeMoment(list.remindAt)}</em>}</span>
      <button type="button" onClick={() => { runAgentAction({ type: 'open', page: 'reminders' }); }}>Ouvrir dans Rappels</button></> : <span>Cette checklist a été supprimée.</span>}</footer>
  </section>;
}

const kinds: Record<CardKind, { name: string; slug: string; icon: ReactNode }> = { fiche: { name: 'Fiche', slug: 'fiche', icon: <BookOpen size={13} /> }, 'mémo': { name: 'Mémo', slug: 'memo', icon: <StickyNote size={13} /> }, 'définition': { name: 'Définition', slug: 'definition', icon: <Quote size={13} /> }, astuce: { name: 'Astuce', slug: 'astuce', icon: <Lightbulb size={13} /> }, attention: { name: 'Attention', slug: 'attention', icon: <TriangleAlert size={13} /> } };
function CardBlock({ block }: { block: Extract<RichBlock, { type: 'card' }> }) {
  const { toast } = useStore(), kind = kinds[block.kind];
  const copy = () => { void navigator.clipboard.writeText([block.title, block.text, ...block.items.map(item => `- ${item}`)].filter(Boolean).join('\n')).then(() => toast('Carte copiée'), () => toast('Copie impossible', true)); };
  return <section className={`rich-block rich-card kind-${kind.slug} ${block.image ? 'has-picture' : ''}`} aria-label={`${kind.name} : ${block.title}`}>
    {block.image && <Picture image={block.image} title={block.title} className="is-side" />}
    <div className="rich-card-body"><header><span className="rich-kind">{kind.icon}{kind.name}</span><button type="button" className="rich-copy" aria-label="Copier la carte" title="Copier la carte" onClick={copy}><Copy size={13} /></button></header>
      <h4>{block.title}</h4>{block.text && <p>{block.text}</p>}{block.items.length > 0 && <ul>{block.items.map((item, index) => <li key={index}>{item}</li>)}</ul>}</div>
  </section>;
}

function FlashcardsBlock({ block }: { block: Extract<RichBlock, { type: 'flashcards' }> }) {
  const [at, setAt] = useState(0), [turned, setTurned] = useState(false), total = block.cards.length, card = block.cards[Math.min(at, total - 1)];
  if (!card) return null;
  const go = (delta: number) => { setAt(value => (value + delta + total) % total); setTurned(false); };
  return <section className="rich-block rich-flashcards" aria-label={`Cartes de révision : ${block.title}`} onKeyDown={event => { if (event.key === 'ArrowRight') { event.preventDefault(); go(1); } else if (event.key === 'ArrowLeft') { event.preventDefault(); go(-1); } }}>
    <header><span className="rich-kind"><RotateCcw size={13} />Cartes de révision</span><h4>{block.title}</h4><b>{at + 1} / {total}</b></header>
    <button type="button" className={`flashcard ${turned ? 'is-turned' : ''}`} aria-live="polite" aria-label={turned ? `Réponse : ${card.answer}. Retourner la carte` : `Question : ${card.question}. Voir la réponse`} onClick={() => setTurned(value => !value)}>
      <span className="flashcard-face is-front"><small>Question</small><span>{card.question}</span><em>Clique pour voir la réponse</em></span>
      <span className="flashcard-face is-back"><small>Réponse</small><span>{card.answer}</span></span>
    </button>
    <footer><button type="button" aria-label="Carte précédente" onClick={() => go(-1)} disabled={total < 2}><ChevronLeft size={15} /></button><span className="flashcard-dots" aria-hidden="true">{block.cards.slice(0, 16).map((_, index) => <i key={index} className={index === at ? 'active' : ''} />)}</span><button type="button" aria-label="Carte suivante" onClick={() => go(1)} disabled={total < 2}><ChevronRight size={15} /></button></footer>
  </section>;
}

function Block({ block }: { block: RichBlock }) {
  if (block.type === 'plan') return <PlanBlock block={block} />;
  if (block.type === 'card') return <CardBlock block={block} />;
  if (block.type === 'flashcards') return <FlashcardsBlock block={block} />;
  if (block.type === 'chart') return <figure className="rich-block rich-chart"><img src={svgAddress(block.svg)} alt={`Graphique : ${block.title}`} /></figure>;
  return <section className="rich-block rich-image" aria-label={`Image : ${block.title}`}><Picture image={block.image} title={block.title} /></section>;
}
/** The blocks of an answer, in the order its actions made them. A picture written as a file (an SVG drawing, for one) is shown too. */
export function Blocks({ steps }: { steps: Step[] }) {
  const shown = useMemo(() => steps.flatMap((step, index) => {
    if (!step.ok) return [];
    const block = readBlock(step.block);
    if (block) return [{ index, block }];
    return step.root && step.path && PICTURE.test(step.path) && !['delete_file', 'move_file', 'find_image', 'generate_image'].includes(step.tool) ? [{ index, block: { type: 'image' as const, title: step.path.split('/').pop() ?? step.path, image: { root: step.root, path: step.path } } }] : [];
  }), [steps]);
  if (!shown.length) return null;
  return <div className="rich-blocks">{shown.map(item => <Block key={item.index} block={item.block} />)}</div>;
}
