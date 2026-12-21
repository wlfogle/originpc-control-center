import { useEffect, useState } from "react";
import { getConnectionStatus } from "../lib/api";
import type { ConnectionStatus } from "../types";

const POLL_MS = 3000;

/**
 * There's no push event for connection status in CONTRACT.md (unlike
 * sensors/power), so this polls `get_connection_status` without overlapping
 * requests. The backend may block opening a device, but does so on a worker.
 */
export function useConnectionStatus(): ConnectionStatus | null {
  const [status, setStatus] = useState<ConnectionStatus | null>(null);

  useEffect(() => {
    let cancelled = false;
    let inFlight = false;

    async function poll() {
      if (inFlight) return;
      inFlight = true;
      try {
        const result = await getConnectionStatus();
        if (!cancelled) setStatus(result);
      } catch (err) {
        console.error("Failed to fetch connection status:", err);
        if (!cancelled) {
          setStatus({ connected: false, device_path: null, error: String(err) });
        }
      } finally { inFlight = false; }
    }

    poll();
    const interval = setInterval(poll, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  return status;
}
