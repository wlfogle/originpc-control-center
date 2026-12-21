import { useRef, useState } from "react";

export function useAction() {
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState(false);
  async function run(action: () => Promise<unknown>, success: string): Promise<boolean> {
    if (locked.current) return false;
    locked.current = true; setBusy(true); setError(false); setMessage("");
    try { await action(); setMessage(success); return true; }
    catch (e) { setError(true); setMessage(String(e)); return false; }
    finally { locked.current = false; setBusy(false); }
  }
  return { busy, message, error, run };
}
