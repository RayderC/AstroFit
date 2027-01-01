import { route, int } from "@/lib/api";
import { syncSession } from "@/lib/repo/sync";

// POST { ops: Op[], now: phone's clock in ms, full?: true } — see lib/workoutOps.ts
export const POST = route<{ id: string }>(({ user, params, body }) => syncSession(user, int(params.id), body ?? {}));
