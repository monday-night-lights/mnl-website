import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyNames } from '../src/import/history/index.js';
import { parseCsvObjects } from '../src/util/csv.js';
import type { Player } from '../src/model/types.js';

describe('First Last names', () => {
  it('makes the full name primary and keeps the old name as nickname and alias', () => {
    const ps: Player[] = [{ id: 'drago', displayName: 'Drago', aliases: ['Dragovic'] }];
    applyNames(ps, [{ id: 'drago', FullName: 'Andy Dragovic', Nickname: 'Drago' }]);
    expect(ps[0]).toMatchObject({ displayName: 'Andy Dragovic', fullName: 'Andy Dragovic', nickname: 'Drago' });
    expect(ps[0]!.aliases).toEqual(['Dragovic', 'Drago']);
  });
  it('leaves players that are not listed alone', () => {
    const ps: Player[] = [{ id: 'carlson', displayName: 'Carlson', aliases: [] }];
    applyNames(ps, [{ id: 'drago', FullName: 'Andy Dragovic', Nickname: '' }]);
    expect(ps[0]!.displayName).toBe('Carlson');
  });
  it('the committed names file has a full name (two or more words) for every row and no repeats', () => {
    const rows = parseCsvObjects(readFileSync('data/history/names.csv', 'utf8'));
    expect(rows.length).toBeGreaterThan(100);
    for (const r of rows) expect((r.FullName ?? '').trim().split(/\s+/).length, r.id).toBeGreaterThanOrEqual(2);
    const lower = rows.map((r) => (r.FullName ?? '').toLowerCase());
    expect(lower.filter((n, i) => lower.indexOf(n) !== i)).toEqual([]);
  });
});

describe('nicknames and AKAs', () => {
  it('drops handles like RAllen and keeps real nicknames', async () => {
    const { isHandle, akasFrom } = await import('../src/import/history/index.js');
    for (const [n, f] of [['RAllen', 'Ryan Allen'], ['AllanZ', 'Allan Zamierowski'], ['JoeE', 'Joe Ellis'], ['TomP', 'Tom Phillips'], ['JFlo', 'John Floreno']] as const) expect(isHandle(n, f), n).toBe(true);
    for (const [n, f] of [['Drago', 'Andy Dragovic'], ['Cipps', 'David Cipparone'], ['Whoop', 'Todd Otto'], ['Busta', 'Brian Bustamante']] as const) expect(isHandle(n, f), n).toBe(false);
  });
  it('treats respellings as search aliases but other nicknames as AKAs', async () => {
    const { akasFrom } = await import('../src/import/history/index.js');
    expect(akasFrom('Andrew Hetes', '', ['Drew', 'Spicy', 'Hetes'])).toEqual(['Spicy']);
    expect(akasFrom('Jeremy Drager', '', ['Panty Dropper', 'Pantydropper', 'Panty', 'Drager'])).toEqual(['Panty Dropper']);
    expect(akasFrom('Andy Dragovic', 'Drago', ['Dragovic', 'Andy Dragovic', 'Drago'])).toEqual([]);
  });
});
