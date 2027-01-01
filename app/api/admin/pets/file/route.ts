import { route } from "@/lib/api";
import { importPets, petFileText } from "@/lib/petFile";

/** The whole pet file, to keep or to share. */
export const GET = route(() => new Response(petFileText(), {
  headers: { "Content-Type": "application/json", "Content-Disposition": 'attachment; filename="astrofit-pets.json"', "Cache-Control": "no-store" },
}), { admin: true });

/** Someone's pet file as the body. Its pets are added to the ones here. */
export const POST = route(({ body }) => importPets(body), { admin: true });
