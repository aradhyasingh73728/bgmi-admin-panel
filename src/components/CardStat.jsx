import React from "react";

const CardStat = ({ label, value, accent = "crimson", subtitle, icon: Icon }) => {
  return (
    <div className="card-stat" data-accent={accent}>
      <div className="card-stat-top">
        <span className="card-label">{label}</span>
        {Icon && (
          <span className="card-icon-chip">
            <Icon size={16} />
          </span>
        )}
      </div>
      <div className="card-value">{value}</div>
      {subtitle && <div className="card-subtext">{subtitle}</div>}
    </div>
  );
};

export default CardStat;