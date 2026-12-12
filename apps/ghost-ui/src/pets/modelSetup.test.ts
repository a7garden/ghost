import { expect, it } from 'vitest';
import type { State } from '@ghost/contract';
import { modelSetup } from './modelSetup';

it('distinguishes provider setup, model selection and an actual outage', () => {
  const check = (ready: boolean, models: string[], defaultModel: string | null = null) =>
    modelSetup({ runtime: { ready }, settings: { defaultModel: defaultModel && { provider: 'p', model: defaultModel }, providers: [{ id: 'p', models: models.map(id => ({ id })) }] } } as unknown as State);
  expect(check(false, [])).toBe('providers');
  expect(check(false, ['m'])).toBe('models');
  expect(check(false, ['m'], 'm')).toBeNull();
  expect(check(true, [])).toBeNull();
});
