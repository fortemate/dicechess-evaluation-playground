// SPDX-FileCopyrightText: 2026 Jegors Čemisovs
// SPDX-License-Identifier: AGPL-3.0-only

import { createGateway, gateway, type EvaluateHandlerDependencies } from '#lib/server/gateway.js';
export const _createEvaluateHandler = (deps?: EvaluateHandlerDependencies) =>
	createGateway(deps)(false);
export const POST = gateway(false);
