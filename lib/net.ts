"use client";

// Whether the server answered last time. The phone's own "online" flag only knows about Wi-Fi and signal, not
// whether anything gets through.
import { useSyncExternalStore } from "react";

let reachable = typeof navigator === "undefined" ? true : navigator.onLine !== false;
const subs = new Set<() => void>();

export const isReachable = () => reachable;
export function setReachable(v: boolean) {
  if (v === reachable) return;
  reachable = v;
  subs.forEach(f => f());
}
export function onReachable(f: () => void) { subs.add(f); return () => { subs.delete(f); }; }
export const useReachable = () => useSyncExternalStore(onReachable, isReachable, () => true);
