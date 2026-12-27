import { expect, it } from 'vitest';
import config from '../vite.config.ts?raw';

it('every test file that measures scaling or takes the time is in the list of files that run alone (vite.config.ts)', () => {
  const files = import.meta.glob<string>(['./**/*.test.ts', '!./timing-tests.test.ts'], { eager: true, query: '?raw', import: 'default' });
  const timing = Object.entries(files).filter(([, text]) => /helpers\/perf|performance\.now|Date\.now\(\) - [a-zA-Z]/.test(text)).map(([path]) => path.slice(2, -'.test.ts'.length));
  const listed = [...(/TIMING_TESTS = \[([^\]]*)\]/.exec(config)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]);
  expect(listed.sort()).toEqual(timing.sort());
});
