import type { State } from '@ghost/contract';

/** Setup is not an outage. Preserve the Host's diagnostics for an already configured model. */
export function modelSetup({ settings, runtime }: Pick<State, 'settings' | 'runtime'>) {
  if (runtime.ready || settings.defaultModel) return null;
  return settings.providers.some(provider => provider.models.length) ? 'models' : 'providers';
}
