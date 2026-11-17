// Small Markdown reader for assistant answers: no HTML is ever produced from the text, only a tree
// the interface renders with its own elements. Unfinished input (a streamed answer) is always valid.
export type Inline =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string }
  | { type: 'strong' | 'em' | 'strike'; children: Inline[] }
  | { type: 'link'; href: string; children: Inline[] };
export type Block =
  | { type: 'paragraph'; inline: Inline[] }
  | { type: 'heading'; level: number; inline: Inline[] }
  | { type: 'code'; language: string; text: string }
  | { type: 'list'; ordered: boolean; start: number; items: Block[][] }
  | { type: 'quote'; blocks: Block[] }
  | { type: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { type: 'rule' };

const TOKEN = /(`+)(?!`)([\s\S]*?[^`])\1(?!`)|\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)|\*\*(?=\S)([\s\S]+?\S)\*\*|__(?=\S)([\s\S]+?\S)__|~~(?=\S)([\s\S]+?\S)~~|\*(?=[^\s*])([^*\n]*?[^\s*])\*(?!\*)|(?<![\p{L}\p{N}_])_(?=[^\s_])([^_\n]*?[^\s_])_(?![\p{L}\p{N}_])|(https?:\/\/[^\s<>]*[^\s<>.,;:!?'")\]])/gu;
const MAX_DEPTH = 6;

export function parseInline(text: string, depth = 0): Inline[] {
  const result: Inline[] = [];
  const push = (value: string) => { if (!value) return; const last = result[result.length - 1]; if (last?.type === 'text') last.text += value; else result.push({ type: 'text', text: value }); };
  if (depth > MAX_DEPTH) { push(text); return result; }
  let cursor = 0;
  for (const match of text.matchAll(TOKEN)) {
    push(text.slice(cursor, match.index));
    cursor = match.index + match[0].length;
    if (match[1]) result.push({ type: 'code', text: match[2].replace(/^ (?=[\s\S]*\S)([\s\S]*) $/, '$1') });
    else if (match[3]) result.push({ type: 'link', href: match[4], children: parseInline(match[3], depth + 1) });
    else if (match[5] ?? match[6]) result.push({ type: 'strong', children: parseInline(match[5] ?? match[6], depth + 1) });
    else if (match[7]) result.push({ type: 'strike', children: parseInline(match[7], depth + 1) });
    else if (match[8] ?? match[9]) result.push({ type: 'em', children: parseInline(match[8] ?? match[9], depth + 1) });
    else result.push({ type: 'link', href: match[10], children: [{ type: 'text', text: match[10] }] });
  }
  push(text.slice(cursor));
  return result;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+#.-]*)[^`]*$/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const DIVIDER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'));
const startsBlock = (line: string, next = '') => FENCE.test(line) || HEADING.test(line) || RULE.test(line) || ITEM.test(line) || /^ {0,3}>/.test(line) || (line.includes('|') && DIVIDER.test(next) && next.includes('-'));

export function parseMarkdown(source: string, depth = 0): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n'), blocks: Block[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) { index++; continue; }
    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[1], body: string[] = []; index++;
      while (index < lines.length && !new RegExp(`^ {0,3}${marker[0]}{${marker.length},}\\s*$`).test(lines[index])) body.push(lines[index++]);
      index++; blocks.push({ type: 'code', language: fence[2], text: body.join('\n') }); continue;
    }
    const heading = HEADING.exec(line);
    if (heading) { blocks.push({ type: 'heading', level: heading[1].length, inline: parseInline(heading[2]) }); index++; continue; }
    if (RULE.test(line)) { blocks.push({ type: 'rule' }); index++; continue; }
    if (/^ {0,3}>/.test(line)) {
      const body: string[] = [];
      while (index < lines.length && /^ {0,3}>/.test(lines[index])) body.push(lines[index++].replace(/^ {0,3}> ?/, ''));
      blocks.push({ type: 'quote', blocks: depth < MAX_DEPTH ? parseMarkdown(body.join('\n'), depth + 1) : [{ type: 'paragraph', inline: parseInline(body.join(' ')) }] }); continue;
    }
    if (line.includes('|') && index + 1 < lines.length && DIVIDER.test(lines[index + 1]) && lines[index + 1].includes('-')) {
      const head = cells(line).map(cell => parseInline(cell)), rows: Inline[][][] = []; index += 2;
      while (index < lines.length && lines[index].includes('|') && lines[index].trim()) rows.push(cells(lines[index++]).map(cell => parseInline(cell)));
      blocks.push({ type: 'table', head, rows }); continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      const ordered = /\d/.test(item[2]), base = item[1].length, items: string[][] = [];
      while (index < lines.length) {
        const current = ITEM.exec(lines[index]);
        if (current && current[1].length <= base + 1 && /\d/.test(current[2]) === ordered) { items.push([current[3]]); index++; continue; }
        // Indented or lazy continuation lines belong to the current item; a blank line only if more of the item follows.
        if (!lines[index].trim()) { if (index + 1 < lines.length && (/^\s{2,}\S/.test(lines[index + 1]) || (ITEM.exec(lines[index + 1])?.[1].length ?? -1) >= base)) { items[items.length - 1].push(''); index++; continue; } break; }
        if (/^\s{2,}/.test(lines[index]) || (current && current[1].length > base + 1)) { items[items.length - 1].push(lines[index].replace(new RegExp(`^\\s{0,${base + 4}}`), '')); index++; continue; }
        if (startsBlock(lines[index], lines[index + 1])) break;
        items[items.length - 1].push(lines[index].trim()); index++;
      }
      blocks.push({ type: 'list', ordered, start: ordered ? Number.parseInt(item[2], 10) || 1 : 1, items: items.map(text => depth < MAX_DEPTH ? parseMarkdown(text.join('\n'), depth + 1) : [{ type: 'paragraph', inline: parseInline(text.join(' ')) }]) });
      continue;
    }
    const paragraph: string[] = [line]; index++;
    while (index < lines.length && lines[index].trim() && !startsBlock(lines[index], lines[index + 1])) paragraph.push(lines[index++]);
    blocks.push({ type: 'paragraph', inline: parseInline(paragraph.join('\n')) });
  }
  return blocks;
}

/** Hides the reasoning a local model may write before its answer. */
export const withoutReasoning = (text: string) => text.replace(/^\s*<think>[\s\S]*?(?:<\/think>\s*|$)/, '');

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inlineHtml = (parts: Inline[]): string => parts.map(part => part.type === 'text' ? escapeHtml(part.text).replace(/\n/g, '<br>') : part.type === 'code' ? `<code>${escapeHtml(part.text)}</code>` : part.type === 'link' ? `<a href="${escapeHtml(part.href)}">${inlineHtml(part.children)}</a>` : `<${part.type === 'strong' ? 'b' : part.type === 'em' ? 'i' : 's'}>${inlineHtml(part.children)}</${part.type === 'strong' ? 'b' : part.type === 'em' ? 'i' : 's'}>`).join('');
/** HTML of a Markdown text, limited to what a note may contain (it still goes through the note sanitizer). Tables become one line per row. */
export function markdownToHtml(source: string): string {
  const render = (blocks: Block[]): string => blocks.map(block => {
    switch (block.type) {
      case 'paragraph': return `<p>${inlineHtml(block.inline)}</p>`;
      case 'heading': return `<${block.level <= 1 ? 'h1' : 'h2'}>${inlineHtml(block.inline)}</${block.level <= 1 ? 'h1' : 'h2'}>`;
      case 'code': return `<pre>${escapeHtml(block.text)}</pre>`;
      case 'list': return `<${block.ordered ? 'ol' : 'ul'}>${block.items.map(item => `<li>${item.length === 1 && item[0].type === 'paragraph' ? inlineHtml(item[0].inline) : render(item)}</li>`).join('')}</${block.ordered ? 'ol' : 'ul'}>`;
      case 'quote': return `<blockquote>${render(block.blocks)}</blockquote>`;
      case 'table': return [block.head, ...block.rows].map(row => `<p>${row.map(inlineHtml).join(' · ')}</p>`).join('');
      default: return '<hr>';
    }
  }).join('');
  return render(parseMarkdown(source));
}
