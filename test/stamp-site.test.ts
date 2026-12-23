import { describe, expect, it } from 'vitest';
import { stampHtml, stampJs } from '../scripts/stamp-site.js';

describe('stamping the site with a version', () => {
  it('tags local imports but not packages, other sites or config.js', () => {
    const src = [
      "import { a } from './a.js';",
      'import b from "../b.js";',
      "import './side.js';",
      "const x = await import('./late.js');",
      "import { c } from 'https://example.com/c.js';",
      "import { d } from './d.js?keep=1';",
      "import './config.js';",
    ].join('\n');
    expect(stampJs(src, 'abc')).toBe(
      [
        "import { a } from './a.js?v=abc';",
        'import b from "../b.js?v=abc";',
        "import './side.js?v=abc';",
        "const x = await import('./late.js?v=abc');",
        "import { c } from 'https://example.com/c.js';",
        "import { d } from './d.js?keep=1';",
        "import './config.js';",
      ].join('\n'),
    );
  });
  it('tags local script, stylesheet and image links in pages', () => {
    const html = '<link rel="stylesheet" href="style.css"><script src="config.js"></script><script type="module" src="app.js"></script><img src="img/logo.png"><a href="#/x">x</a><link href="https://fonts.googleapis.com/x.css">';
    expect(stampHtml(html, 'abc')).toBe(
      '<link rel="stylesheet" href="style.css?v=abc"><script src="config.js"></script><script type="module" src="app.js?v=abc"></script><img src="img/logo.png?v=abc"><a href="#/x">x</a><link href="https://fonts.googleapis.com/x.css">',
    );
  });
});
