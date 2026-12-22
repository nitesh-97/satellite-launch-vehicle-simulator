import { expect, it } from 'vitest';

const sources = import.meta.glob('../../src/sim/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

it('keeps the simulation free of Three.js and the page', () => {
  expect(Object.keys(sources).length).toBeGreaterThan(5);
  for (const [file, code] of Object.entries(sources)) {
    const imports = [...code.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    for (const path of imports) expect(path, file).toMatch(/^\.\/|^\.\.\/config\//);
    expect(code, file).not.toMatch(/\b(document|window|performance)\./);
  }
});
