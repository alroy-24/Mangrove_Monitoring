"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, MapPin, Trash2, X } from "lucide-react";

export interface ModalConfig {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "default";
  /** When set, renders a text input and passes the trimmed value to onConfirm. */
  inputDefault?: string;
  inputPlaceholder?: string;
  onConfirm: (value?: string) => void;
}

export default function ConfirmModal({
  modal,
  onClose,
}: {
  modal: ModalConfig | null;
  onClose: () => void;
}) {
  const [value, setValue] = useState("");
  const isPrompt = modal?.inputDefault !== undefined;

  useEffect(() => {
    if (modal) setValue(modal.inputDefault ?? "");
  }, [modal]);

  useEffect(() => {
    if (!modal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modal, onClose]);

  if (!modal) return null;

  const isDanger = modal.tone === "danger";

  function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (!modal) return;
    if (isPrompt) {
      const trimmed = value.trim();
      if (!trimmed) return;
      modal.onConfirm(trimmed);
    } else {
      modal.onConfirm();
    }
    onClose();
  }

  return createPortal(
    <div
      className="fixed inset-0 !mt-0 z-50 flex items-center justify-center p-4 bg-white/15 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={submit}
        className="w-full max-w-md bg-white rounded-xl border border-border shadow-card-hover overflow-hidden"
      >
        <div className="px-5 py-4 bg-mint/40 border-b border-border flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className={`p-1.5 rounded-lg ${
                isDanger
                  ? "bg-danger-light text-danger"
                  : "bg-mint border border-mint-border text-canopy"
              }`}
            >
              {isPrompt ? <MapPin className="w-4 h-4" /> : isDanger ? <Trash2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
            </span>
            <h3 id="modal-title" className="font-display font-semibold text-base text-canopy">
              {modal.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1 rounded-md text-muted hover:text-foreground hover:bg-white/80 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          <p className="text-sm text-muted leading-relaxed">{modal.message}</p>
          {isPrompt && (
            <input
              type="text"
              autoFocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={modal.inputPlaceholder}
              className="w-full rounded-lg border border-border bg-slate-50 px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-teal-dark/30 focus:border-teal-dark"
            />
          )}
        </div>

        <div className="px-5 py-3.5 bg-slate-50 border-t border-border flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-border bg-white hover:bg-slate-100 text-sm font-medium text-foreground transition-colors"
          >
            {modal.cancelLabel ?? "Cancel"}
          </button>
          <button
            type="submit"
            disabled={isPrompt && !value.trim()}
            className={`px-4 py-2 rounded-lg text-sm font-medium text-white transition-colors disabled:opacity-50 ${
              isDanger
                ? "bg-danger hover:bg-red-700"
                : "bg-teal-dark hover:bg-teal"
            }`}
          >
            {modal.confirmLabel ?? "Confirm"}
          </button>
        </div>
      </form>
    </div>,
    document.body
  );
}
