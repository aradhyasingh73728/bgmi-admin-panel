import React from "react";
import { IconClose } from "./Icons";

const ConfirmModal = ({
  open,
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  variant = "danger",
  loading = false,
  onConfirm,
  onCancel,
  children,
}) => {
  if (!open) return null;

  return (
    <div
      className="ca-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={() => !loading && onCancel?.()}
    >
      <div className="ca-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="ca-modal-header">
          <h3>{title}</h3>
          <button
            type="button"
            className="ca-icon-btn"
            onClick={onCancel}
            disabled={loading}
            aria-label="Close dialog"
          >
            <IconClose size={16} />
          </button>
        </div>

        {message && <p className="ca-modal-body">{message}</p>}
        {children}

        <div className="ca-modal-actions">
          <button
            type="button"
            className="btn-secondary"
            onClick={onCancel}
            disabled={loading}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={variant === "primary" ? "btn-primary" : "btn-danger"}
            onClick={onConfirm}
            disabled={loading}
          >
            {loading ? "Processing..." : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

export default ConfirmModal;
