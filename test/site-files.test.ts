import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('site files', () => {
  it('have no leftover merge conflict markers', () => {
    const bad = readdirSync('site').filter((f) => /\.(css|js|html)$/.test(f) && /^(<{7}|={7}|>{7})( |$)/m.test(readFileSync(`site/${f}`, 'utf8')));
    expect(bad).toEqual([]);
  });
});
