import React from "react";
import { IconAlert, IconRefresh } from "./Icons";

export const OnlineStatusBanner = ({ isOnline }) => {
  if (isOnline) return null;

  return (
    <div className="ca-offline-banner" role="alert">
      <div className="ca-offline-banner-inner">
        <IconAlert size={16} />
        <span>
          Offline Mode — Financial approvals, prize settlements, and admin write actions are temporarily locked until connection is restored.
        </span>
      </div>
    </div>
  );
};

export const ServiceWorkerUpdateBanner = ({ registration, onDismiss, onUpdate }) => {
  if (!registration) return null;

  return (
    <div className="ca-sw-banner" role="status">
      <span>A newer build of CRIMSON ARENA ADMIN is ready.</span>
      <div className="ca-sw-banner-actions">
        <button type="button" className="btn-primary" onClick={onUpdate}>
          <IconRefresh size={14} />
          <span>Update Now</span>
        </button>
        <button type="button" className="btn-secondary" onClick={onDismiss}>
          Later
        </button>
      </div>
    </div>
  );
};
