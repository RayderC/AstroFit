import { route } from "@/lib/api";
import { getPets, petAction } from "@/lib/repo/pets";

export const GET = route(({ user }) => getPets(user));

// POST { action: starter|open|buy|shiny|showShiny|boost|name|evolve|buddy, species?, rollId?, nickname?, on?, to? }
export const POST = route(({ user, body }) => petAction(user, body ?? {}) ?? { ok: true });
