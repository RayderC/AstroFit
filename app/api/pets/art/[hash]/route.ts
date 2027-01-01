import { notFound, route } from "@/lib/api";
import { petImage } from "@/lib/petFile";

/** A pet's picture. The name is made from the picture itself, so it never changes. */
export const GET = route(({ params }) => {
  const img = petImage(params.hash);
  if (!img) throw notFound();
  return new Response(new Uint8Array(img.data), { headers: { "Content-Type": img.type, "Cache-Control": "private, max-age=31536000, immutable" } });
});
