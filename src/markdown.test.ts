import { describe, expect, it } from 'vitest';
import { parseInline, parseMarkdown, withoutReasoning } from './markdown';

describe('markdown', () => {
  it('reads inline styles, code and links', () => {
    expect(parseInline('Un **mot** et du `code`.')).toEqual([{ type: 'text', text: 'Un ' }, { type: 'strong', children: [{ type: 'text', text: 'mot' }] }, { type: 'text', text: ' et du ' }, { type: 'code', text: 'code' }, { type: 'text', text: '.' }]);
    expect(parseInline('*it* _it_ ~~non~~').map(part => part.type)).toEqual(['em', 'text', 'em', 'text', 'strike']);
    expect(parseInline('snake_case_name et 2*3*4')).toEqual([{ type: 'text', text: 'snake_case_name et 2' }, { type: 'em', children: [{ type: 'text', text: '3' }] }, { type: 'text', text: '4' }]);
    expect(parseInline('[doc](https://example.com/a) puis https://epitech.eu/x.')).toEqual([{ type: 'link', href: 'https://example.com/a', children: [{ type: 'text', text: 'doc' }] }, { type: 'text', text: ' puis ' }, { type: 'link', href: 'https://epitech.eu/x', children: [{ type: 'text', text: 'https://epitech.eu/x' }] }, { type: 'text', text: '.' }]);
  });
  it('never turns unsafe links or HTML into elements', () => {
    expect(parseInline('[x](javascript:alert(1)) <img src=x onerror=1>')).toEqual([{ type: 'text', text: '[x](javascript:alert(1)) <img src=x onerror=1>' }]);
    expect(parseMarkdown('<script>alert(1)</script>')).toEqual([{ type: 'paragraph', inline: [{ type: 'text', text: '<script>alert(1)</script>' }] }]);
  });
  it('reads blocks: headings, lists, code, quotes, tables and rules', () => {
    const blocks = parseMarkdown('# Titre\n\nTexte\nsuite\n\n- un\n- deux\n  suite\n\n1. a\n2. b\n\n```c\nint main(void) { return 0; }\n```\n\n> cité\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n---');
    expect(blocks.map(block => block.type)).toEqual(['heading', 'paragraph', 'list', 'list', 'code', 'quote', 'table', 'rule']);
    expect(blocks[1]).toEqual({ type: 'paragraph', inline: [{ type: 'text', text: 'Texte\nsuite' }] });
    const [, , bullets, numbers, code, , table] = blocks;
    expect(bullets.type === 'list' && !bullets.ordered && bullets.items.length).toBe(2);
    expect(numbers.type === 'list' && numbers.ordered && numbers.start).toBe(1);
    expect(code).toEqual({ type: 'code', language: 'c', text: 'int main(void) { return 0; }' });
    expect(table.type === 'table' && table.rows[0].map(cell => cell[0])).toEqual([{ type: 'text', text: '1' }, { type: 'text', text: '2' }]);
  });
  it('keeps nested lists and code inside list items', () => {
    const [list] = parseMarkdown('- parent\n  - enfant\n- autre\n\n  ```sh\n  ls\n  ```');
    expect(list.type).toBe('list');
    if (list.type !== 'list') return;
    expect(list.items[0].map(block => block.type)).toEqual(['paragraph', 'list']);
    expect(list.items[1].map(block => block.type)).toEqual(['paragraph', 'code']);
  });
  it('accepts an answer that is still being written', () => {
    expect(parseMarkdown('Voici :\n```python\nprint(1)')).toEqual([{ type: 'paragraph', inline: [{ type: 'text', text: 'Voici :' }] }, { type: 'code', language: 'python', text: 'print(1)' }]);
    expect(parseInline('un **gras pas fini')).toEqual([{ type: 'text', text: 'un **gras pas fini' }]);
  });
  it('hides the reasoning block of local models', () => {
    expect(withoutReasoning('<think>je réfléchis</think>\n\nRéponse')).toBe('Réponse');
    expect(withoutReasoning('<think>en cours')).toBe('');
    expect(withoutReasoning('Pas de <think> ici')).toBe('Pas de <think> ici');
  });
});
