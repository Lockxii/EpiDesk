import { describe, expect, it } from 'vitest';
import { HIGHLIGHT_COLORS, TEXT_COLORS, noteColor, noteColors, sameColor } from './rich-note';

// cleanNoteHtml needs a DOM: its handling of whole notes is covered in tests/notes-style.spec.ts. These cover the rules it applies to `style`.
describe('colours kept in a note', () => {
  it('accepts hex and rgb()/rgba() written with plain numbers', () => {
    for (const value of ['#e5484d', '#FFF', '#ffe08a80', 'rgb(229, 72, 77)', 'rgb(0,0,0)', 'rgba(250, 204, 21, 0.42)', 'rgba(1,2,3,.4)', 'rgba(1, 2, 3, 1)']) expect(noteColor(value)).toBe(value.trim().toLowerCase());
  });
  it('refuses everything else', () => {
    for (const value of ['red', 'yellow', 'transparent', 'inherit', 'currentcolor', 'var(--accent)', 'url(https://example.com/x.png)', 'url(javascript:alert(1))', 'expression(alert(1))', 'rgb(300, 0, 0)', 'rgb(1,2)', 'rgb(1 2 3)', 'rgba(1,2,3,2)', 'hsl(0, 50%, 50%)', 'rgb(calc(1), 2, 3)', '#12', '#12345', '#ggg', 'rgb(1,2,3) url(x)', '#fff /* x */', '\\72 ed', `rgb(1,2,3)${'0'.repeat(40)}`]) expect(noteColor(value), value).toBe('');
  });
  it('keeps only the text colour and the highlight of a style attribute', () => {
    expect(noteColors('color: rgb(229, 72, 77); background-color: rgba(250, 204, 21, 0.42);')).toEqual({ color: 'rgb(229, 72, 77)', background: 'rgba(250, 204, 21, 0.42)' });
    expect(noteColors('font-size:40px;color:#3b6ff5;position:fixed;top:0')).toEqual({ color: '#3b6ff5' });
    expect(noteColors('background:#ffeeaa')).toEqual({ background: '#ffeeaa' });
    expect(noteColors('COLOR: #ABCDEF !important')).toEqual({ color: '#abcdef' });
  });
  it('drops unsafe or unknown values, and tricks hidden in the declaration', () => {
    expect(noteColors('background: url(https://not-trusted.example/a.png)')).toEqual({});
    expect(noteColors('background-color: var(--x); color: expression(alert(1))')).toEqual({});
    expect(noteColors('background: #fff url(x.png)')).toEqual({});
    expect(noteColors('color: red')).toEqual({});
    expect(noteColors('background-image: url(x); border-color: #fff; -webkit-text-fill-color: #fff; caret-color: #fff')).toEqual({});
    expect(noteColors('color: rgb(1,2,3); color: url(x)')).toEqual({ color: 'rgb(1,2,3)' });
    expect(noteColors('')).toEqual({});
  });
  it('offers palettes the sanitizer keeps, with distinct French names', () => {
    for (const palette of [TEXT_COLORS, HIGHLIGHT_COLORS]) {
      expect(palette.length).toBeGreaterThanOrEqual(8);
      expect(new Set(palette.map(swatch => swatch.name)).size).toBe(palette.length);
      for (const swatch of palette) expect(noteColor(swatch.value), swatch.name).toBe(swatch.value);
    }
  });
  it('recognises a colour whatever the browser did to its spacing', () => {
    expect(sameColor('rgba(248, 113, 113, 0.4)', 'rgba(248,113,113,.4)')).toBe(true);
    expect(sameColor('rgb(229, 72, 77)', 'rgb(229,72,77)')).toBe(true);
    expect(sameColor('rgb(229, 72, 77)', 'rgba(229, 72, 77, 0.4)')).toBe(false);
    expect(sameColor('rgb(229, 72, 77)', '')).toBe(false);
  });
});
