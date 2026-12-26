import { client, messageOf } from '../api/client.ts';
import { type DataState, emptyData } from './data.ts';
import { createStore } from './store.ts';
import { showToast } from './ui.ts';

/** Everything the engine told us. Pushed messages and answers keep it current. */
export const data = createStore<DataState>(emptyData());

export const engineNow = (): number => client().now();
export const showError = (error: unknown): void => showToast(messageOf(error), undefined, 'var(--warn)');
