import { useEffect, useState } from "react";
import type { InventoryItem } from "@core/types";
import { dispensaryService } from "../api/dispensaryService";

type InventoryState =
  | { scope: string; status: "loading"; items: InventoryItem[] }
  | { scope: string; status: "ready"; items: InventoryItem[] }
  | { scope: string; status: "error"; items: InventoryItem[]; message: string };

export function usePartnerInventory(hospitalId: string, userId: string, enabled: boolean): InventoryState {
  const scope = JSON.stringify([hospitalId, userId]);
  const [state, setState] = useState<InventoryState>({ scope, status: "loading", items: [] });

  useEffect(() => {
    if (!enabled) {
      setState({ scope, status: "loading", items: [] });
      return;
    }
    const controller = new AbortController();
    setState({ scope, status: "loading", items: [] });
    void dispensaryService.inventory.getForHospital(hospitalId, controller.signal).then(
      (items) => {
        if (!controller.signal.aborted) setState({ scope, status: "ready", items });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setState({
            scope, status: "error", items: [],
            message: error instanceof Error ? error.message : "Partner inventory is unavailable.",
          });
        }
      },
    );
    return () => controller.abort();
  }, [enabled, hospitalId, scope]);

  return enabled && state.scope === scope ? state : { scope, status: "loading", items: [] };
}
