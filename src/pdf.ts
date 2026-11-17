// A small PDF writer: a Markdown document becomes an A4 PDF using the fonts every PDF reader has (Helvetica, Courier),
// so there is no font file and no library. Enough for a revision sheet, a plan or a memo: a title band, headings,
// paragraphs, lists (with boxes to tick), code, quotes, tables, page numbers.
import { parseMarkdown } from './markdown';
import type { Block, Inline } from './markdown';

const WIDTH = 595.28, HEIGHT = 841.89, MARGIN = 56, BOTTOM = 60;
type Font = 'F1' | 'F2' | 'F3' | 'F4'; // Helvetica, Helvetica-Bold, Helvetica-Oblique, Courier
// Helvetica advance widths (thousandths of the font size) for the characters 32 to 126.
const HELVETICA = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
// Characters of the Windows-1252 page that are not at their Unicode position.
const CP1252: Record<string, number> = { '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8a, '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f };
const REPLACED: Record<string, string> = { '→': '->', '←': '<-', '⇒': '=>', '≤': '<=', '≥': '>=', '≠': '!=', '✓': 'v', '✔': 'v', '✗': 'x', '✘': 'x', '−': '-', '‑': '-', ' ': ' ', ' ': ' ', '\t': '    ' };
/** Text as the bytes of the Windows-1252 page (one character per byte); what the page cannot write becomes its closest form. */
export function encode(text: string): string {
  let out = '';
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if (code === 0xa0) out += ' ';
    else if (code >= 32 && code < 127 || code > 0xa0 && code <= 0xff) out += char;
    else if (CP1252[char] !== undefined) out += String.fromCharCode(CP1252[char]);
    else if (REPLACED[char] !== undefined) out += REPLACED[char];
    else { const base = char.normalize('NFD').replace(/[̀-ͯ]/g, ''); out += base.length === 1 && base.charCodeAt(0) >= 32 && base.charCodeAt(0) < 127 ? base : code > 0xffff || code < 32 ? '' : '?'; }
  }
  return out;
}
const WIDE: Record<number, number> = { 0x80: 556, 0x85: 1000, 0x8c: 1000, 0x91: 222, 0x92: 222, 0x93: 333, 0x94: 333, 0x95: 350, 0x96: 556, 0x97: 1000, 0x9c: 944, 0xab: 556, 0xbb: 556, 0xb0: 400, 0xb7: 278 };
/** Width of an encoded text. Accented letters are as wide as their base letter; bold is a little wider. */
function measure(text: string, font: Font, size: number): number {
  if (font === 'F4') return text.length * 0.6 * size;
  let total = 0;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code < 127) { total += HELVETICA[code - 32] ?? 556; continue; }
    if (WIDE[code]) { total += WIDE[code]; continue; }
    const base = String.fromCharCode(code).normalize('NFD').charCodeAt(0);
    total += base >= 32 && base < 127 ? HELVETICA[base - 32] : 556;
  }
  return total * size / 1000 * (font === 'F2' ? 1.06 : 1);
}
const hex = (text: string) => { let out = ''; for (let index = 0; index < text.length; index++) out += text.charCodeAt(index).toString(16).padStart(2, '0'); return `<${out}>`; };
const number = (value: number) => Number(value.toFixed(2)).toString();

type Piece = { text: string; font: Font };
function flatten(inline: Inline[], font: Font = 'F1'): Piece[] {
  return inline.flatMap((part): Piece[] => part.type === 'text' ? [{ text: part.text, font }] : part.type === 'code' ? [{ text: part.text, font: 'F4' }] : part.type === 'link' ? flatten(part.children, font) : flatten(part.children, part.type === 'strong' ? 'F2' : part.type === 'em' ? 'F3' : font));
}

/** Lays text out page after page, from the top; `y` is the baseline of the next line. */
class Sheet {
  pages: string[][] = [[]];
  y = HEIGHT - MARGIN;
  get ops() { return this.pages[this.pages.length - 1]; }
  room(height: number) { if (this.y - height < BOTTOM) { this.pages.push([]); this.y = HEIGHT - MARGIN; } }
  text(x: number, y: number, text: string, font: Font, size: number, colour = '0.13 0.15 0.2') { if (text) this.ops.push(`BT ${colour} rg /${font} ${number(size)} Tf ${number(x)} ${number(y)} Td ${hex(text)} Tj ET`); }
  box(x: number, y: number, width: number, height: number, colour: string) { this.ops.push(`${colour} rg ${number(x)} ${number(y)} ${number(width)} ${number(height)} re f`); }
  line(x1: number, y1: number, x2: number, y2: number, colour = '0.8 0.82 0.86', width = 0.7) { this.ops.push(`${colour} RG ${number(width)} w ${number(x1)} ${number(y1)} m ${number(x2)} ${number(y2)} l S`); }
  /** Words wrapped inside `width`, as lines of pieces; a word longer than a line is cut. */
  wrap(pieces: Piece[], size: number, width: number): Piece[][] {
    const lines: Piece[][] = [[]];
    let used = 0;
    const push = (text: string, font: Font) => { const line = lines[lines.length - 1], last = line[line.length - 1]; if (last && last.font === font) last.text += text; else line.push({ text, font }); used += measure(text, font, size); };
    for (const piece of pieces) for (const token of encode(piece.text).split(/(\s+)/)) {
      if (!token) continue;
      if (/^\s+$/.test(token)) { if (token.includes('\n')) { lines.push([]); used = 0; } else if (used > 0) push(' ', piece.font); continue; }
      let word = token;
      if (used > 0 && used + measure(word, piece.font, size) > width) { lines.push([]); used = 0; }
      while (measure(word, piece.font, size) > width && word.length > 1) { let cut = word.length - 1; while (cut > 1 && measure(word.slice(0, cut), piece.font, size) > width) cut--; push(word.slice(0, cut), piece.font); lines.push([]); used = 0; word = word.slice(cut); }
      push(word, piece.font);
    }
    return lines.map(line => { const last = line[line.length - 1]; if (last) last.text = last.text.replace(/\s+$/, ''); return line.filter(piece => piece.text); }).filter((line, _index, all) => line.length || all.length === 1);
  }
  paragraph(pieces: Piece[], size: number, x: number, width: number, colour?: string, leading = size * 1.42) {
    for (const line of this.wrap(pieces, size, width)) {
      this.room(leading);
      let at = x;
      for (const piece of line) { this.text(at, this.y - size, piece.text, piece.font, piece.font === 'F4' ? size * 0.92 : size, colour); at += measure(piece.text, piece.font, piece.font === 'F4' ? size * 0.92 : size); }
      this.y -= leading;
    }
  }
}

function draw(sheet: Sheet, blocks: Block[], x: number, width: number) {
  for (const block of blocks) {
    if (block.type === 'heading') {
      const size = block.level <= 1 ? 17 : block.level === 2 ? 14 : 12;
      sheet.y -= size * 0.55; sheet.room(size * 2.4);
      sheet.paragraph(flatten(block.inline, 'F2'), size, x, width, block.level <= 2 ? '0.004 0.227 0.984' : undefined);
      sheet.y -= 3;
    } else if (block.type === 'paragraph') { sheet.paragraph(flatten(block.inline), 11, x, width); sheet.y -= 6; }
    else if (block.type === 'code') {
      const size = 9, leading = 12.5, lines = block.text.split('\n').map(encode);
      sheet.y -= 2;
      for (const [index, line] of lines.entries()) {
        sheet.room(leading);
        sheet.box(x, sheet.y - leading + (index === lines.length - 1 ? -4 : 0), width, leading + (index === 0 ? 4 : 0) + (index === lines.length - 1 ? 4 : 0), '0.95 0.96 0.98');
        let rest = line; const fits = Math.max(8, Math.floor((width - 16) / (0.6 * size)));
        // A line of code too long for the page continues on the next line rather than leaving the sheet.
        sheet.text(x + 8, sheet.y - size - (index === 0 ? 0 : 0), rest.slice(0, fits), 'F4', size, '0.2 0.22 0.3');
        sheet.y -= leading; rest = rest.slice(fits);
        while (rest) { sheet.room(leading); sheet.box(x, sheet.y - leading, width, leading, '0.95 0.96 0.98'); sheet.text(x + 8, sheet.y - size, rest.slice(0, fits), 'F4', size, '0.2 0.22 0.3'); sheet.y -= leading; rest = rest.slice(fits); }
      }
      sheet.y -= 12;
    } else if (block.type === 'list') {
      block.items.forEach((item, index) => {
        const [first, ...rest] = item, pieces = first?.type === 'paragraph' ? flatten(first.inline) : [], task = /^\[( |x|X)\]\s+/.exec(pieces[0]?.text ?? '');
        if (task) pieces[0] = { ...pieces[0], text: pieces[0].text.slice(task[0].length) };
        sheet.room(16);
        const top = sheet.y;
        if (task) { sheet.ops.push(`0.45 0.5 0.6 RG 0.9 w ${number(x + 2)} ${number(top - 11)} 8.5 8.5 re S`); if (task[1] !== ' ') { sheet.line(x + 3.6, top - 6.6, x + 5.7, top - 9.2, '0.004 0.227 0.984', 1.3); sheet.line(x + 5.7, top - 9.2, x + 9.4, top - 3.8, '0.004 0.227 0.984', 1.3); } }
        else sheet.text(x + 3, top - 11, encode(block.ordered ? `${block.start + index}.` : '•'), 'F1', 11, '0.35 0.4 0.5');
        if (first?.type === 'paragraph') sheet.paragraph(pieces, 11, x + 18, width - 18); else if (first) draw(sheet, [first], x + 18, width - 18);
        if (rest.length) draw(sheet, rest, x + 18, width - 18);
        sheet.y -= 1.5;
      });
      sheet.y -= 5;
    } else if (block.type === 'quote') {
      const pageBefore = sheet.pages.length, top = sheet.y;
      draw(sheet, block.blocks, x + 14, width - 14);
      // The bar follows the quote on the page where it started (a quote that crosses a page keeps its indent).
      if (sheet.pages.length === pageBefore) sheet.box(x, sheet.y + 4, 3, top - sheet.y - 4, '0.004 0.227 0.984');
      sheet.y -= 2;
    } else if (block.type === 'table') {
      const columns = Math.max(1, block.head.length), cell = width / columns, row = (cells: Inline[][], bold: boolean) => {
        const wrapped = Array.from({ length: columns }, (_, column) => sheet.wrap(flatten(cells[column] ?? [], bold ? 'F2' : 'F1'), 9.5, cell - 12)), height = Math.max(...wrapped.map(lines => lines.length)) * 13 + 8;
        sheet.room(height);
        if (bold) sheet.box(x, sheet.y - height, width, height, '0.93 0.95 1');
        wrapped.forEach((lines, column) => lines.forEach((line, at) => { let from = x + column * cell + 6; for (const piece of line) { sheet.text(from, sheet.y - 13 - at * 13 + 1, piece.text, piece.font, 9.5); from += measure(piece.text, piece.font, 9.5); } }));
        sheet.line(x, sheet.y - height, x + width, sheet.y - height);
        sheet.y -= height;
      };
      sheet.y -= 2; sheet.line(x, sheet.y, x + width, sheet.y);
      row(block.head, true);
      block.rows.forEach(cells => row(cells, false));
      sheet.y -= 10;
    } else { sheet.room(14); sheet.line(x, sheet.y - 5, x + width, sheet.y - 5); sheet.y -= 14; }
  }
}

/** The PDF file of a document written in Markdown, with its title in a band at the top of the first page. */
export function markdownToPdf(title: string, markdown: string, date = new Date()): Uint8Array {
  const sheet = new Sheet(), width = WIDTH - MARGIN * 2, heading = encode(title.trim() || 'Document');
  // A first heading that repeats the title is not printed twice.
  const blocks = parseMarkdown(markdown), first = blocks[0];
  if (first?.type === 'heading' && encode(flatten(first.inline).map(piece => piece.text).join('')).trim().toLowerCase() === heading.toLowerCase()) blocks.shift();
  const lines = sheet.wrap([{ text: title.trim() || 'Document', font: 'F2' }], 20, width - 8).slice(0, 3), band = 44 + lines.length * 25;
  sheet.box(0, HEIGHT - band, WIDTH, band, '0.004 0.227 0.984');
  lines.forEach((line, index) => sheet.text(MARGIN, HEIGHT - 40 - index * 25, line.map(piece => piece.text).join(''), 'F2', 20, '1 1 1'));
  sheet.text(MARGIN, HEIGHT - band + 13, encode(date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })), 'F1', 9, '0.82 0.87 1');
  sheet.y = HEIGHT - band - 26;
  draw(sheet, blocks, MARGIN, width);
  // Objects: catalogue, page tree, four fonts, then one page and its content for each sheet, and the document information.
  const fonts = ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Courier'], total = sheet.pages.length, objects: string[] = [];
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push(`<< /Type /Pages /Kids [${sheet.pages.map((_, index) => `${7 + index * 2} 0 R`).join(' ')}] /Count ${total} /MediaBox [0 0 ${WIDTH} ${HEIGHT}] /Resources << /Font << ${fonts.map((_, index) => `/F${index + 1} ${3 + index} 0 R`).join(' ')} >> >> >>`);
  for (const name of fonts) objects.push(`<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`);
  sheet.pages.forEach((ops, index) => {
    const foot = `${index + 1} / ${total}`, footer = [`BT 0.55 0.58 0.65 rg /F1 8 Tf ${number(MARGIN)} 34 Td ${hex(heading.slice(0, 80))} Tj ET`, `BT 0.55 0.58 0.65 rg /F1 8 Tf ${number(WIDTH - MARGIN - measure(foot, 'F1', 8))} 34 Td ${hex(foot)} Tj ET`];
    const content = [...ops, ...footer].join('\n');
    objects.push(`<< /Type /Page /Parent 2 0 R /Contents ${8 + index * 2} 0 R >>`);
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });
  const utf16 = (text: string) => { let out = 'FEFF'; for (let index = 0; index < text.length; index++) out += text.charCodeAt(index).toString(16).padStart(4, '0'); return `<${out.toUpperCase()}>`; };
  objects.push(`<< /Title ${utf16((title.trim() || 'Document').slice(0, 200))} /Producer (EpiDesk) /Creator (EpiDesk) >>`);
  let file = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets = objects.map((object, index) => { const at = file.length; file += `${index + 1} 0 obj\n${object}\nendobj\n`; return at; });
  const xref = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(at => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${objects.length} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  // Every character written above is below 256: one byte each.
  const bytes = new Uint8Array(file.length);
  for (let index = 0; index < file.length; index++) bytes[index] = file.charCodeAt(index) & 0xff;
  return bytes;
}
/** Bytes as base64, for the desktop side. */
export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}
