import React, { useEffect, useState, useSyncExternalStore } from "react";
import { Modal } from "../../shared/ui/Modal";
import { hasChunkLoadFailure, subscribeToChunkLoadFailure } from "../../core/api/query/cacheReload";
import { startVersionMonitor } from "../../core/api/query/versionMonitor";

export const UpdateNotice: React.FC = () => {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const chunkLoadFailed = useSyncExternalStore(subscribeToChunkLoadFailure, hasChunkLoadFailure, () => false);

  useEffect(() => {
    if (!import.meta.env.PROD) return;
    return startVersionMonitor(__APP_BUILD_ID__, setUpdateAvailable);
  }, []);

  if (!updateAvailable && !chunkLoadFailed) return null;

  return (
    <>
      <div role="status" aria-live="polite" className="bg-amber-100 text-amber-950 border-b border-amber-300 px-4 py-3 flex flex-wrap items-center justify-center gap-3 text-sm">
        <span>
          {chunkLoadFailed
            ? "A section could not be loaded. Save your work before refreshing."
            : "An application update is available. Refresh when your work is saved."}
        </span>
        <button type="button" onClick={() => setConfirming(true)} className="rounded-lg bg-amber-900 px-3 py-1.5 font-bold text-white">
          Review refresh
        </button>
      </div>
      <Modal isOpen={confirming} onClose={() => setConfirming(false)} title="Refresh the application?" size="sm">
        <div className="space-y-4 text-sm text-stone-700">
          <p>Save any changes, finish uploads, and stop recordings before refreshing. Unsaved work may be lost.</p>
          <div className="flex flex-wrap gap-3">
            <button type="button" onClick={() => setConfirming(false)} className="rounded-lg border border-stone-300 px-4 py-2 font-semibold">Not now</button>
            <button type="button" onClick={() => window.location.reload()} className="rounded-lg bg-amber-900 px-4 py-2 font-bold text-white">Refresh now</button>
          </div>
        </div>
      </Modal>
    </>
  );
};
