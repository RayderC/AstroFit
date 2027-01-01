import { route } from "@/lib/api";
import { offlineKit } from "@/lib/repo/sessions";

// What a phone keeps so exercises and cardio can be added with no connection.
export const GET = route(({ user }) => offlineKit(user));
