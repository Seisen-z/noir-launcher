import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  CheckCircle2,
  Info,
  TriangleAlert,
  X,
} from "lucide-react";
export type ToastKind = "info" | "success" | "warning" | "error";
export type ToastInput = {
  kind?: ToastKind;
  title: string;
  body: string;
  action?: { label: string; onClick: () => void };
};
type Toast = ToastInput & { id: string; createdAt: number };
const ToastContext = createContext<(value: ToastInput) => void>(() => {});
export const useToast = () => useContext(ToastContext);
export function useToastMessage(
  kind: ToastKind,
  title?: string,
): [string, Dispatch<SetStateAction<string>>] {
  const [message, setMessage] = useState("");
  const notify = useToast();
  useEffect(() => {
    if (message)
      notify({
        kind,
        title:
          title ||
          {
            info: "Noir",
            success: "Action completed",
            warning: "Attention needed",
            error: "Unable to complete action",
          }[kind],
        body: message,
      });
  }, [message, notify, kind, title]);
  return [message, setMessage];
}
function ToastCard({
  toast,
  onDismiss,
}: {
  toast: Toast;
  onDismiss: (id: string) => void;
}) {
  const duration =
    toast.kind === "error" || toast.kind === "warning" ? 12000 : 7000;
  const remaining = useRef(duration),
    started = useRef(0),
    timer = useRef<ReturnType<typeof setTimeout>>();
  const hovered = useRef(false),
    focused = useRef(false);
  const clear = useCallback(() => {
    if (timer.current !== undefined) {
      clearTimeout(timer.current);
      timer.current = undefined;
      remaining.current = Math.max(
        0,
        remaining.current - (Date.now() - started.current),
      );
    }
  }, []);
  const resume = useCallback(() => {
    if (hovered.current || focused.current || timer.current !== undefined)
      return;
    started.current = Date.now();
    timer.current = setTimeout(() => onDismiss(toast.id), remaining.current);
  }, [toast.id, onDismiss]);
  useEffect(() => {
    resume();
    return clear;
  }, [resume, clear]);
  const Icon = {
    info: Info,
    success: CheckCircle2,
    warning: TriangleAlert,
    error: AlertCircle,
  }[toast.kind || "info"];
  return (
    <article
      className={`toast-card ${toast.kind || "info"}`}
      role={toast.kind === "error" ? "alert" : "status"}
      onMouseEnter={() => {
        hovered.current = true;
        clear();
      }}
      onMouseLeave={() => {
        hovered.current = false;
        resume();
      }}
      onFocusCapture={() => {
        focused.current = true;
        clear();
      }}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          focused.current = false;
          resume();
        }
      }}
    >
      <Icon className="toast-symbol" size={17} aria-hidden="true" />
      <div className="toast-copy">
        <strong>{toast.title}</strong>
        <p>{toast.body}</p>
        <time dateTime={new Date(toast.createdAt).toISOString()}>
          {new Date(toast.createdAt).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </time>
        {toast.action && (
          <button
            className="toast-action"
            onClick={() => {
              toast.action!.onClick();
              onDismiss(toast.id);
            }}
          >
            {toast.action.label}
          </button>
        )}
      </div>
      <button
        className="toast-close"
        aria-label="Dismiss notification"
        onClick={() => onDismiss(toast.id)}
      >
        <X size={15} />
      </button>
    </article>
  );
}
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const notify = useCallback((value: ToastInput) => {
    const toast = { ...value, id: crypto.randomUUID(), createdAt: Date.now() };
    setItems((current) =>
      current.some(
        (item) =>
          item.title === value.title &&
          item.body === value.body &&
          item.kind === value.kind,
      )
        ? current
        : [...current.slice(-3), toast],
    );
  }, []);
  const dismiss = useCallback(
    (id: string) =>
      setItems((current) => current.filter((item) => item.id !== id)),
    [],
  );
  return (
    <ToastContext.Provider value={notify}>
      {children}
      {createPortal(
        <aside className="toast-stack" aria-label="Notifications">
          {items.map((toast) => (
            <ToastCard key={toast.id} toast={toast} onDismiss={dismiss} />
          ))}
        </aside>,
        document.body,
      )}
    </ToastContext.Provider>
  );
}
