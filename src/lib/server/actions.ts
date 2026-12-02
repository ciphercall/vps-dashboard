// Shared implementation of the four project mutations, so `deploy`, `redeploy`,
// `teardown` and `reset-db` cannot drift apart. Each route file stays a thin
// wrapper that only declares its own handler.

import { FleetError, deploy, redeploy, resetDb, teardown } from './fleet.js';
import type { FleetMutationResult } from './fleet.js';

export type ProjectAction = 'deploy' | 'redeploy' | 'teardown' | 'reset-db';

const HANDLERS: Record<ProjectAction, (slug: string) => Promise<FleetMutationResult>> = {
	deploy,
	redeploy,
	teardown,
	'reset-db': resetDb,
};

export function isProjectAction(value: string): value is ProjectAction {
	return value === 'deploy' || value === 'redeploy' || value === 'teardown' || value === 'reset-db';
}

export interface ProjectActionResult {
	status: number;
	body: Record<string, unknown>;
}

/**
 * Proxy a mutation to the fleet. The dashboard does not enforce the
 * teardown/reset-db confirmation — the UI sends an `X-Confirm-Project` header and
 * a `{ confirm: slug }` body, but the server's job is only to forward the call
 * (with the admin token in a header) and pass the fleet's status through.
 */
export async function runProjectAction(
	action: ProjectAction,
	slug: string
): Promise<ProjectActionResult> {
	try {
		const result = await HANDLERS[action](slug);
		return {
			status: result.status || 200,
			body: {
				ok: true,
				action,
				slug,
				project: result.project,
				fleet: result.data,
			},
		};
	} catch (err: unknown) {
		const status = err instanceof FleetError ? err.status : 502;
		const message = (err as Error)?.message ?? `${action} failed`;
		const code = err instanceof FleetError ? err.code : 'fleet_error';
		return { status, body: { ok: false, action, slug, error: message, code } };
	}
}
