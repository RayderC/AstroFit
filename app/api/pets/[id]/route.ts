import { int, notFound, route } from "@/lib/api";
import { petsAllowed, viewPets } from "@/lib/repo/pets";

// Another person's collection, view only.
export const GET = route<{ id: string }>(({ params }) => {
  if (!petsAllowed()) throw notFound();
  return viewPets(int(params.id));
});
