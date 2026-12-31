import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { movingCases, OUT } from '../../../scripts/moving-cases';

it('the cases the server’s move is tested on are those of the phone’s, moved as the phone moves them (npm run moving:cases)', () => {
  expect(JSON.parse(readFileSync(OUT, 'utf-8'))).toEqual(movingCases());
});
