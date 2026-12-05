import { route } from "@/lib/api";
import { keyStatus, newKey, removeKey } from "@/lib/healthImport";

// The personal key a phone uses to send workouts in.
export const GET = route(({ user }) => keyStatus(user.id));
export const POST = route(({ user }) => ({ ...keyStatus(user.id), key: newKey(user.id) }));
export const DELETE = route(({ user }) => { removeKey(user.id); return keyStatus(user.id); });
