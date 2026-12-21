// SPDX-FileCopyrightText: 2026 Jegors Čemisovs
// SPDX-License-Identifier: AGPL-3.0-only

import { turnsEnabled } from '#lib/server/gateway.js';
export const load = () => ({
	turnsEnabled: turnsEnabled(),
	deepEnabled: Boolean(process.env.DEEP_REVIEW_SOCKET),
});
