// What an answer can show besides text: a plan to tick, a card, revision cards, a chart, an image. An agent's tool
// produces one of these blocks; it is kept with the action that made it (as JSON) and drawn under the answer.
// Charts are drawn here as SVG, from numbers only: nothing an agent writes is ever inserted as markup.

/** An image kept on this computer, inside a folder the agent may reach. `credit` says where it comes from. */
export type ImageRef = { root: string; path: string; credit?: string };
export const cardKinds = ['fiche', 'mémo', 'définition', 'astuce', 'attention'] as const;
export type CardKind = typeof cardKinds[number];
export type RichBlock =
  | { type: 'plan'; id?: string; title: string; steps: { text: string; done?: boolean }[]; image?: ImageRef }
  | { type: 'card'; kind: CardKind; title: string; text: string; items: string[]; image?: ImageRef }
  | { type: 'flashcards'; title: string; cards: { question: string; answer: string }[] }
  | { type: 'chart'; title: string; svg: string }
  | { type: 'image'; title: string; image: ImageRef };

const isText = (value: unknown): value is string => typeof value === 'string';
const imageRef = (value: unknown): ImageRef | undefined => { const image = value as ImageRef | undefined; return image && isText(image.root) && isText(image.path) ? { root: image.root, path: image.path, credit: isText(image.credit) ? image.credit : undefined } : undefined; };
/** Reads a stored block, or null when it is not one (a damaged or unknown block is simply not shown). */
export function readBlock(json?: string): RichBlock | null {
  if (!json) return null;
  try {
    const value = JSON.parse(json) as Record<string, unknown>;
    if (!value || !isText(value.title)) return null;
    if (value.type === 'plan' && Array.isArray(value.steps)) return { type: 'plan', id: isText(value.id) ? value.id : undefined, title: value.title, steps: value.steps.filter(step => step && isText((step as { text?: unknown }).text)).map(step => ({ text: (step as { text: string }).text, done: (step as { done?: unknown }).done === true })), image: imageRef(value.image) };
    if (value.type === 'card' && isText(value.text)) return { type: 'card', kind: (cardKinds as readonly string[]).includes(value.kind as string) ? value.kind as CardKind : 'fiche', title: value.title, text: value.text, items: Array.isArray(value.items) ? value.items.filter(isText) : [], image: imageRef(value.image) };
    if (value.type === 'flashcards' && Array.isArray(value.cards)) return { type: 'flashcards', title: value.title, cards: value.cards.filter(card => card && isText((card as { question?: unknown }).question) && isText((card as { answer?: unknown }).answer)).map(card => ({ question: (card as { question: string }).question, answer: (card as { answer: string }).answer })) };
    if (value.type === 'chart' && isText(value.svg) && value.svg.startsWith('<svg ')) return { type: 'chart', title: value.title, svg: value.svg };
    const image = imageRef(value.image);
    if (value.type === 'image' && image) return { type: 'image', title: value.title, image };
    return null;
  } catch { return null; }
}

const escapeXml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const short = (value: string, max: number) => value.length > max ? `${value.slice(0, max - 1)}…` : value;
const PALETTE = ['#4778ff', '#3bb990', '#e6b85c', '#ef8069', '#ad83ee', '#57c2d9', '#f08bc0', '#9aa5b8'];
const figure = (value: number) => Math.abs(value) >= 1000 ? Math.round(value).toLocaleString('fr-FR') : String(Number(value.toPrecision(4)));
export const chartTypes = ['barres', 'lignes', 'camembert'] as const;
export type ChartType = typeof chartTypes[number];
/** A bar chart, a line chart or a pie chart as a standalone SVG. The colours read on a dark and on a light background. */
export function chartSvg({ type, title, labels, values, unit = '' }: { type: ChartType; title: string; labels: string[]; values: number[]; unit?: string }): string {
  const width = 640, height = 360, count = Math.min(labels.length, values.length, 24), names = labels.slice(0, count).map(label => escapeXml(short(label, 18))), numbers = values.slice(0, count);
  const text = (x: number, y: number, content: string, extra = '') => `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" ${extra}>${content}</text>`;
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="Poppins, Segoe UI, Arial, sans-serif" font-size="12" fill="#8b95a8">`, text(24, 30, escapeXml(short(title, 60)), 'font-size="16" font-weight="600" fill="#aab3c5"')];
  const suffix = unit ? ` ${escapeXml(short(unit, 8))}` : '';
  if (type === 'camembert') {
    const total = numbers.reduce((sum, value) => sum + Math.max(0, value), 0) || 1, cx = 170, cy = 200, radius = 120;
    let angle = -Math.PI / 2;
    numbers.forEach((value, index) => {
      const share = Math.max(0, value) / total, next = angle + share * Math.PI * 2, large = share > 0.5 ? 1 : 0, colour = PALETTE[index % PALETTE.length];
      // A full circle cannot be drawn as one arc: two halves instead.
      if (share >= 0.9999) parts.push(`<circle cx="${cx}" cy="${cy}" r="${radius}" fill="${colour}"/>`);
      else if (share > 0) parts.push(`<path d="M${cx} ${cy} L${(cx + radius * Math.cos(angle)).toFixed(2)} ${(cy + radius * Math.sin(angle)).toFixed(2)} A${radius} ${radius} 0 ${large} 1 ${(cx + radius * Math.cos(next)).toFixed(2)} ${(cy + radius * Math.sin(next)).toFixed(2)} Z" fill="${colour}"/>`);
      angle = next;
      const y = 80 + index * 22;
      if (y < height - 10) parts.push(`<rect x="340" y="${y - 10}" width="12" height="12" rx="3" fill="${colour}"/>`, text(360, y, `${names[index]} · ${figure(value)}${suffix} (${Math.round(share * 100)} %)`));
    });
  } else {
    const left = 56, right = width - 24, top = 56, bottom = height - 48, max = Math.max(...numbers, 0), min = Math.min(...numbers, 0), span = max - min || 1, y = (value: number) => bottom - (value - min) / span * (bottom - top), slot = (right - left) / Math.max(1, count);
    for (let line = 0; line <= 4; line++) { const value = min + span * line / 4; parts.push(`<line x1="${left}" y1="${y(value).toFixed(1)}" x2="${right}" y2="${y(value).toFixed(1)}" stroke="#8b95a8" stroke-opacity="${line === 0 ? 0.5 : 0.18}"/>`, text(left - 8, y(value) + 4, figure(value), 'text-anchor="end" font-size="11"')); }
    if (type === 'lignes') parts.push(`<polyline fill="none" stroke="${PALETTE[0]}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="${numbers.map((value, index) => `${(left + slot * (index + 0.5)).toFixed(1)},${y(value).toFixed(1)}`).join(' ')}"/>`);
    numbers.forEach((value, index) => {
      const centre = left + slot * (index + 0.5);
      if (type === 'lignes') parts.push(`<circle cx="${centre.toFixed(1)}" cy="${y(value).toFixed(1)}" r="4" fill="${PALETTE[0]}"/>`);
      else { const bar = Math.min(56, slot * 0.64), from = y(Math.max(value, 0)), to = y(Math.min(value, 0)); parts.push(`<rect x="${(centre - bar / 2).toFixed(1)}" y="${from.toFixed(1)}" width="${bar.toFixed(1)}" height="${Math.max(1, to - from).toFixed(1)}" rx="5" fill="${PALETTE[index % PALETTE.length]}"/>`); }
      if (count <= 12) parts.push(text(centre, y(value) - 8, `${figure(value)}${suffix}`, 'text-anchor="middle" font-size="11" fill="#aab3c5"'));
      parts.push(text(centre, bottom + 18, count > 8 ? short(names[index], 8) : names[index], 'text-anchor="middle" font-size="11"'));
    });
  }
  parts.push('</svg>');
  return parts.join('');
}
/** A drawn SVG as an address an <img> can show. */
export const svgAddress = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
