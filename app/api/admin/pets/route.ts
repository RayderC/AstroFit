import { route } from "@/lib/api";
import { petsAllowed } from "@/lib/repo/pets";
import { setSetting } from "@/lib/settings";

// Pets for the whole site. Turning them off hides them and keeps everyone's collection.
export const GET = route(() => ({ on: petsAllowed() }), { admin: true });
export const PUT = route(({ body }) => {
  setSetting("pets_off", body?.on ? null : "1");
  return { on: petsAllowed() };
}, { admin: true });
