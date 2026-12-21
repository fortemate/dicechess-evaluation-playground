// SPDX-FileCopyrightText: 2026 Jegors Čemisovs
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen, fireEvent } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import ReplyExample from './ReplyExample.svelte';

afterEach(() => vi.unstubAllGlobals());

it('allows retrying a failed worker and distinguishes a completed empty result', async () => {
	const terminate = vi.fn();
	let attempts = 0;
	vi.stubGlobal(
		'Worker',
		class {
			terminate = terminate;
			onerror!: () => void;
			onmessage!: (event: { data: null }) => void;
			postMessage() {
				if (++attempts === 1) this.onerror();
				else this.onmessage({ data: null });
			}
		},
	);
	render(ReplyExample, { root: 'fixture', moves: ['e1f1'] });
	const action = () => screen.getByRole('button', { name: 'Show a possible capture' });
	await fireEvent.click(action());
	expect(screen.getByText(/Reply search failed/)).toBeTruthy();
	await fireEvent.click(action());
	expect(screen.getByText('No example verified.')).toBeTruthy();
	expect(screen.queryByText(/Reply search failed/)).toBeNull();
	expect(terminate).toHaveBeenCalledTimes(2);
});
