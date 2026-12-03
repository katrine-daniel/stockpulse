import { useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { useDemo } from "../state/DemoStore.tsx";
import { API_URL } from "../lib/api.ts";
import { Button } from "./ui.tsx";

/** Shown while the app connects to the API. Free hosting can take up to a minute to wake up. */
export function Connecting() {
  const { goOffline } = useDemo();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 4000);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-4 py-24 text-center" role="status" aria-live="polite">
      <LoaderCircle className="size-8 animate-spin text-teal-600" />
      <h1 className="mt-5 text-xl font-semibold">Connecting to StockPulse</h1>
      <p className="mt-2 text-sm text-slate-600">Loading stores, stock and reservations from the API.</p>
      {slow && (
        <>
          <p className="mt-4 text-sm text-slate-500">
            The server may be waking up. On free hosting this can take up to a minute.
          </p>
          <Button variant="secondary" className="mt-5" onClick={goOffline}>Use the offline demo instead</Button>
          <p className="mt-3 break-all text-xs text-slate-400">{API_URL}</p>
        </>
      )}
    </div>
  );
}
