"use client";

import { useReachable } from "@/lib/net";

/** Says when nothing is getting through, and how much is waiting on this phone. */
export default function OfflineBar({ count, slow, storageFull }: { count: number; slow: boolean; storageFull: boolean }) {
  const online = useReachable();
  if (online && !slow) return null;
  const changes = `${count} ${count === 1 ? "change" : "changes"}`;
  return (
    <div className={`offline-bar ${online ? "saving" : ""}`} role="status">
      {storageFull && count ? `${changes} not saved. This phone's storage is full, so keep AstroFit open`
        : online ? `Saving ${changes}…`
        : count ? `Offline, ${changes} saved on this phone` : "Offline"}
    </div>
  );
}
