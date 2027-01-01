"use client";

import { createContext, useContext } from "react";
import type { PetDTO } from "@/lib/pets";
import type { DistanceUnit, WeightUnit } from "@/lib/units";

export type Me = {
  id: number;
  username: string;
  isAdmin: boolean;
  weightUnit: WeightUnit;
  distanceUnit: DistanceUnit;
  restDefault: number;
  petsOn: boolean;
  /** An admin can turn pets off for everyone. */
  petsAllowed: boolean;
  /** Null while pets are off. */
  pet: { buddy: PetDTO | null; eggs: number; count: number; ready: boolean } | null;
};

export const MeContext = createContext<{ me: Me; reloadMe: () => void } | null>(null);

export function useMe() {
  const v = useContext(MeContext);
  if (!v) throw new Error("useMe outside MeContext");
  return v;
}
