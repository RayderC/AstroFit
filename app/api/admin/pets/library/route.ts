import { bad, route } from "@/lib/api";
import { deletePet, deleteSet, editorState, savePet, saveSet, startFile } from "@/lib/petFile";

export const GET = route(() => {
  if (!editorState().error) startFile();
  return editorState();
}, { admin: true });

// POST { action: savePet|deletePet|saveSet|deleteSet, pet?, set?, id? }
export const POST = route(({ body }) => {
  switch (body?.action) {
    case "savePet": savePet(body.pet); break;
    case "deletePet": deletePet(body.id); break;
    case "saveSet": saveSet(body.set); break;
    case "deleteSet": deleteSet(body.id); break;
    default: throw bad("Unknown action");
  }
  return editorState();
}, { admin: true });
