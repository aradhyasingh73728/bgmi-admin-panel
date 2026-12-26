import React, { useState } from "react";
import { usePWAInstall } from "../utils/pwa";
import { IconDownload, IconClose } from "./Icons";

const PWAInstallButton = ({ compact = false }) => {
  const { canInstall, isInstalled, isIOS, promptInstall } = usePWAInstall();
  const [showIOSModal, setShowIOSModal] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (!canInstall && !isIOS) {
    return null;
  }

  const handleClick = async () => {
    if (canInstall) {
      await promptInstall();
    } else if (isIOS) {
      setShowIOSModal(true);
    }
  };

  return (
    <>
      <button
        type="button"
        className={compact ? "ca-install-btn ca-install-btn--compact" : "ca-install-btn"}
        onClick={handleClick}
        aria-label="Install Crimson Arena Admin App"
      >
        <IconDownload size={15} />
        <span>{compact ? "Install" : "Install App"}</span>
      </button>

      {showIOSModal && (
        <div
          className="ca-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Install Crimson Arena on iOS"
          onClick={() => setShowIOSModal(false)}
        >
          <div className="ca-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="ca-modal-header">
              <h3>Install on iOS Safari</h3>
              <button
                type="button"
                className="ca-icon-btn"
                onClick={() => setShowIOSModal(false)}
                aria-label="Close instructions"
              >
                <IconClose size={16} />
              </button>
            </div>
            <p className="ca-modal-body">
              Tap the <strong>Share</strong> icon in Safari&apos;s toolbar and choose{" "}
              <strong>Add to Home Screen</strong> to install CRIMSON ARENA ADMIN as a standalone app.
            </p>
            <div className="ca-modal-actions">
              <button
                type="button"
                className="btn-primary"
                onClick={() => setShowIOSModal(false)}
              >
                Got It
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default PWAInstallButton;
