"use client";

import { X } from "lucide-react";
import { useEffect, useEffectEvent, useId, useRef, type ReactNode } from "react";

let scrollLocks = 0;
let previousOverflow = "";

function lockPageScroll() {
  if (scrollLocks++ === 0) {
    previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  return () => {
    if (--scrollLocks === 0) document.body.style.overflow = previousOverflow;
  };
}

export function Modal({
  open,
  onClose,
  title,
  children,
  wide = false,
  panelClassName,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  wide?: boolean;
  panelClassName?: string;
}) {
  const close = useEffectEvent(onClose);
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    const node = panel.current;
    if (!open || !node) return;
    const previous = document.activeElement;
    // Uma confirmação pode estar acima do editor, que por sua vez fica sobre o quadro.
    const topmost = () => {
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      return dialogs[dialogs.length - 1] === node;
    };
    if (topmost() && !node.contains(previous)) node.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || (e.key !== "Escape" && e.key !== "Tab") || !topmost()) return;
      if (e.key === "Escape") {
        e.preventDefault();
        close();
        return;
      }
      const focusable = Array.from(node.querySelectorAll<HTMLElement>(
        'a[href],button,input,select,textarea,[tabindex],[contenteditable="true"]',
      )).filter((el) => el.tabIndex >= 0 && !el.matches(":disabled") && el.getClientRects().length);
      const first = focusable[0] ?? node;
      const last = focusable.at(-1) ?? node;
      if (document.activeElement === (e.shiftKey ? first : last) || !focusable.includes(document.activeElement as HTMLElement)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    };
    window.addEventListener("keydown", onKey);
    // Keep the lock across timer ticks/form edits and overlapping dialogs.
    const unlock = lockPageScroll();
    return () => {
      window.removeEventListener("keydown", onKey);
      unlock();
      if (previous instanceof HTMLElement && previous.isConnected && !node.contains(previous)) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-4 backdrop-blur-sm sm:items-center-safe"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        className={`card relative w-full outline-none ${panelClassName ?? (wide ? "max-w-3xl" : "max-w-xl")} bg-surface-2 p-5 sm:p-6`}
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <div id={titleId} className="min-w-0 flex-1">{title}</div>
          <button
            type="button"
            onClick={onClose}
            className="btn btn-ghost -mr-2 -mt-1 h-8 w-8 p-0"
            aria-label="Fechar"
          >
            <X size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
