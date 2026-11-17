import { describe, expect, it } from 'vitest';
import { encode, markdownToPdf, toBase64 } from './pdf';
import { chartSvg, readBlock, svgAddress } from './rich';

const SAMPLE = `# Les pipes Unix

Un **pipe** relie \`deux\` processus — c’est l’idée : la sortie de l’un devient l’entrée de l’autre, *sans fichier* entre les deux.

## À retenir

- [x] \`pipe()\` crée deux descripteurs
- [ ] \`dup2()\` remplace l’entrée ou la sortie standard
- fermer les extrémités inutiles

1. créer le tube
2. \`fork()\`

\`\`\`c
int fd[2];
pipe(fd);
if (fork() == 0) { dup2(fd[1], STDOUT_FILENO); }
\`\`\`

> Un tube est à sens unique.

| Appel | Rôle |
|---|---|
| pipe | crée le tube |
| dup2 | redirige « proprement » |

---

Fin de la fiche.
`;
const asText = (bytes: Uint8Array) => Array.from(bytes, byte => String.fromCharCode(byte)).join('');

describe('rich output', () => {
  it('writes a PDF whose table of objects points at its objects', () => {
    const bytes = markdownToPdf('Fiche : les pipes « Unix »', SAMPLE, new Date(2026, 10, 17)), text = asText(bytes);
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text.endsWith('%%EOF\n')).toBe(true);
    const start = Number(/startxref\n(\d+)\n%%EOF/.exec(text)![1]);
    expect(text.slice(start, start + 4)).toBe('xref');
    const offsets = [...text.slice(start).matchAll(/(\d{10}) 00000 n /g)].map(found => Number(found[1]));
    expect(offsets.length).toBe(9);
    offsets.forEach((offset, index) => expect(text.slice(offset, offset + `${index + 1} 0 obj`.length)).toBe(`${index + 1} 0 obj`));
    // Each content stream is exactly as long as it says.
    const streams = [...text.matchAll(/<< \/Length (\d+) >>\nstream\n/g)];
    expect(streams.length).toBe(1);
    for (const found of streams) { const from = found.index + found[0].length; expect(text.slice(from + Number(found[1]), from + Number(found[1]) + 10)).toBe('\nendstream'); }
    expect(text).toContain('/Count 1');
    expect(text).toContain('/BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding');
    // The text is written one byte per character: "pipe" in bold, the apostrophe of « c’est » as 0x92, the tick of the first box drawn.
    expect(text).toContain('/F2 11 Tf');
    expect(text).toContain('<70697065>');
    expect(text).toContain('6392657374');
    expect(text).toContain('8.5 8.5 re S');
    // The title is in the document information, and the first heading that repeats nothing is kept.
    expect(text).toContain('/Title <FEFF0046006900630068006500200');
    expect(text).toContain('<31202f2031>');
  });
  it('breaks a long document into pages and keeps what a page cannot write readable', () => {
    const text = asText(markdownToPdf('Long', Array.from({ length: 140 }, (_, index) => `Paragraphe ${index + 1} : une ligne de texte assez longue pour remplir la largeur de la page et passer à la ligne suivante.`).join('\n\n')));
    const pages = Number(/\/Count (\d+)/.exec(text)![1]);
    expect(pages).toBeGreaterThan(3);
    expect([...text.matchAll(/\/Type \/Page /g)].length).toBe(pages);
    // "1 / N" is written as bytes: the digits of the first page number, a slash, the total.
    expect(text).toContain(`<${Array.from(`1 / ${pages}`, char => char.charCodeAt(0).toString(16)).join('')}>`);
    expect(encode('é « œ » … — → ✓ ’ €')).toBe('é « \x9c » \x85 \x97 -> v \x92 \x80');
    expect(encode('日本 😀 Ж ñ\u00a0x')).toBe('??  ? ñ x');
    expect(toBase64(new Uint8Array([37, 80, 68, 70, 255]))).toBe('JVBERv8=');
    // An empty document still opens.
    expect(asText(markdownToPdf('', '')).includes('/Count 1')).toBe(true);
  });
  it('draws charts from numbers only', () => {
    const bars = chartSvg({ type: 'barres', title: 'Notes <du> semestre', labels: ['C', 'Unix & shell', 'Web'], values: [3.5, 4, 2], unit: '/ 4' });
    expect(bars.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"')).toBe(true);
    expect((bars.match(/<rect /g) ?? []).length).toBe(3);
    // Whatever a label holds, it is written as text.
    expect(bars).toContain('Notes &lt;du&gt; semestre');
    expect(bars).toContain('Unix &amp; shell');
    expect(bars).toContain('3.5 / 4');
    expect(bars).not.toContain('<script');
    const lines = chartSvg({ type: 'lignes', title: 'Focus', labels: ['L', 'M', 'M', 'J'], values: [30, 45, 0, 60] });
    expect((lines.match(/<circle /g) ?? []).length).toBe(4);
    expect(lines).toContain('<polyline');
    const pie = chartSvg({ type: 'camembert', title: 'Temps', labels: ['Code', 'Cours'], values: [3, 1] });
    expect((pie.match(/<path /g) ?? []).length).toBe(2);
    expect(pie).toContain('Code · 3 (75 %)');
    expect(chartSvg({ type: 'camembert', title: 'Tout', labels: ['Un'], values: [5] })).toContain('<circle cx="170"');
    expect(chartSvg({ type: 'barres', title: 'Vide', labels: [], values: [] }).endsWith('</svg>')).toBe(true);
    expect(svgAddress('<svg a="1"/>')).toBe('data:image/svg+xml;charset=utf-8,%3Csvg%20a%3D%221%22%2F%3E');
  });
  it('reads stored blocks and ignores what is not one', () => {
    expect(readBlock(JSON.stringify({ type: 'plan', title: 'Portfolio', steps: [{ text: 'Maquette', done: true }, { text: 'Intégration' }, { nope: 1 }], image: { root: 'C:/docs', path: 'Images/a.jpg', credit: 'NASA · CC0' } }))).toEqual({ type: 'plan', title: 'Portfolio', steps: [{ text: 'Maquette', done: true }, { text: 'Intégration', done: false }], image: { root: 'C:/docs', path: 'Images/a.jpg', credit: 'NASA · CC0' } });
    expect(readBlock(JSON.stringify({ type: 'card', kind: 'inconnu', title: 'Pipe', text: 'Un tube.', items: ['a', 2] }))).toEqual({ type: 'card', kind: 'fiche', title: 'Pipe', text: 'Un tube.', items: ['a'], image: undefined });
    expect(readBlock(JSON.stringify({ type: 'flashcards', title: 'C', cards: [{ question: 'q', answer: 'a' }, { question: 'seule' }] }))).toEqual({ type: 'flashcards', title: 'C', cards: [{ question: 'q', answer: 'a' }] });
    expect(readBlock(JSON.stringify({ type: 'chart', title: 'Notes', svg: '<svg xmlns="x"></svg>' }))?.type).toBe('chart');
    // A chart that is not a drawing made here is not shown.
    expect(readBlock(JSON.stringify({ type: 'chart', title: 'Notes', svg: '<img onerror=x>' }))).toBeNull();
    expect(readBlock(JSON.stringify({ type: 'image', title: 'Fusée', image: { root: 'C:/docs', path: 'a.png' } }))).toEqual({ type: 'image', title: 'Fusée', image: { root: 'C:/docs', path: 'a.png', credit: undefined } });
    for (const bad of [undefined, '', '{', 'null', '{"type":"plan"}', '{"type":"autre","title":"x"}', '{"type":"image","title":"x"}']) expect(readBlock(bad)).toBeNull();
  });
});
