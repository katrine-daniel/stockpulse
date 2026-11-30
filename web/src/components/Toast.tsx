import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { BellRing, CircleCheck, Info, X } from "lucide-react";

type Tone = "success" | "info" | "alert";
interface ToastItem { id: number; title: string; body?: string; tone: Tone }

const ToastCtx = createContext<(t: Omit<ToastItem, "id">) => void>(() => {});

export const useToast = () => useContext(ToastCtx);

let nextId = 1;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  const push = useCallback(
    (t: Omit<ToastItem, "id">) => {
      const id = nextId++;
      setItems((xs) => [...xs.slice(-3), { ...t, id }]);
      setTimeout(() => dismiss(id), 4500);
    },
    [dismiss],
  );

  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex flex-col items-center gap-2 p-4 sm:items-end"
      >
        {items.map((t) => {
          const Icon = t.tone === "success" ? CircleCheck : t.tone === "alert" ? BellRing : Info;
          return (
            <div
              key={t.id}
              role="status"
              className="pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-xl border border-neutral-200 bg-white p-3.5 shadow-lg shadow-neutral-900/5"
            >
              <Icon
                className={
                  t.tone === "success" ? "mt-0.5 size-5 shrink-0 text-emerald-600" : t.tone === "alert" ? "mt-0.5 size-5 shrink-0 text-violet-600" : "mt-0.5 size-5 shrink-0 text-neutral-500"
                }
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-neutral-900">{t.title}</p>
                {t.body && <p className="mt-0.5 text-sm text-neutral-600">{t.body}</p>}
              </div>
              <button
                onClick={() => dismiss(t.id)}
                className="rounded-md p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
                aria-label="Dismiss notification"
              >
                <X className="size-4" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastCtx.Provider>
  );
}
