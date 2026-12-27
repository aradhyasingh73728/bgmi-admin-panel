import React, {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { IconClose, IconSearch } from "./Icons";

const normalizeSpace = (value) =>
  String(value ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();

const compactText = (value) => normalizeSpace(value).replace(/\s+/g, "");

const formatOptionDisplay = (option) => {
  if (!option) return "";
  const name = option.bgmiName || option.label || "";
  const id = option.bgmiId && option.bgmiId !== "N/A" ? option.bgmiId : "";
  return id ? `${name} · ${id}` : name;
};

const getMatchScore = (option, queryNorm, queryCompact) => {
  const nameNorm = normalizeSpace(option.bgmiName || option.label);
  const nameCompact = compactText(option.bgmiName || option.label);
  const idNorm = normalizeSpace(option.bgmiId);
  const idCompact = compactText(option.bgmiId);
  const playerNorm = normalizeSpace(option.playerName);
  const playerCompact = compactText(option.playerName);
  const profileNorm = normalizeSpace(option.profileId);
  const profileCompact = compactText(option.profileId);

  if (
    (nameNorm && nameNorm === queryNorm) ||
    (idNorm && idNorm === queryNorm) ||
    (queryCompact && nameCompact && nameCompact === queryCompact) ||
    (queryCompact && idCompact && idCompact === queryCompact)
  ) {
    return 0;
  }

  if (
    (nameNorm && nameNorm.startsWith(queryNorm)) ||
    (idNorm && idNorm.startsWith(queryNorm)) ||
    (queryCompact && nameCompact && nameCompact.startsWith(queryCompact)) ||
    (queryCompact && idCompact && idCompact.startsWith(queryCompact))
  ) {
    return 1;
  }

  if (
    (nameNorm && nameNorm.includes(queryNorm)) ||
    (idNorm && idNorm.includes(queryNorm)) ||
    (queryCompact && nameCompact && nameCompact.includes(queryCompact)) ||
    (queryCompact && idCompact && idCompact.includes(queryCompact))
  ) {
    return 2;
  }

  if (
    (playerNorm && playerNorm.includes(queryNorm)) ||
    (profileNorm && profileNorm.includes(queryNorm)) ||
    (queryCompact && playerCompact && playerCompact.includes(queryCompact)) ||
    (queryCompact && profileCompact && profileCompact.includes(queryCompact))
  ) {
    return 3;
  }

  return -1;
};

const PlayerSearchSelect = ({
  options = [],
  value = "",
  onChange,
  disabled = false,
  placeholder = "Search BGMI name or ID...",
  ariaLabel = "Search player",
  emptyText = "No player found",
}) => {
  const listboxId = useId();
  const containerRef = useRef(null);
  const inputRef = useRef(null);
  const menuRef = useRef(null);

  const selectedOption = useMemo(
    () => options.find((opt) => String(opt.value) === String(value)) || null,
    [options, value]
  );

  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [isTyping, setIsTyping] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [menuStyle, setMenuStyle] = useState({
    top: 0,
    left: 0,
    width: 280,
    maxHeight: 260,
    direction: "down",
  });

  const displayValue = isTyping
    ? query
    : selectedOption
    ? formatOptionDisplay(selectedOption)
    : "";

  const filteredOptions = useMemo(() => {
    const queryNorm = isTyping ? normalizeSpace(query) : "";
    const queryCompact = isTyping ? compactText(query) : "";

    if (!queryNorm) {
      return [...options].sort((a, b) => {
        if (Boolean(a.disabled) !== Boolean(b.disabled)) {
          return a.disabled ? 1 : -1;
        }
        return normalizeSpace(a.bgmiName || a.label).localeCompare(
          normalizeSpace(b.bgmiName || b.label)
        );
      });
    }

    const scored = [];
    for (const option of options) {
      const score = getMatchScore(option, queryNorm, queryCompact);
      if (score >= 0) {
        scored.push({ option, score });
      }
    }

    scored.sort((a, b) => {
      if (a.score !== b.score) return a.score - b.score;
      if (Boolean(a.option.disabled) !== Boolean(b.option.disabled)) {
        return a.option.disabled ? 1 : -1;
      }
      return normalizeSpace(a.option.bgmiName || a.option.label).localeCompare(
        normalizeSpace(b.option.bgmiName || b.option.label)
      );
    });

    return scored.map((entry) => entry.option);
  }, [options, query, isTyping]);

  const updatePosition = useCallback(() => {
    const anchor = containerRef.current;
    if (!anchor) return;

    const rect = anchor.getBoundingClientRect();
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    const viewportTop = vv ? vv.offsetTop : 0;
    const viewportLeft = vv ? vv.offsetLeft : 0;
    const viewportWidth = vv
      ? vv.width
      : typeof window !== "undefined"
      ? window.innerWidth
      : 1024;
    const viewportHeight = vv
      ? vv.height
      : typeof window !== "undefined"
      ? window.innerHeight
      : 768;

    const gap = 6;
    const margin = 8;
    const spaceBelow = viewportTop + viewportHeight - rect.bottom - gap - margin;
    const spaceAbove = rect.top - viewportTop - gap - margin;
    const openUp = spaceBelow < 180 && spaceAbove > spaceBelow;
    const availableHeight = Math.max(120, Math.min(280, openUp ? spaceAbove : spaceBelow));

    const minMenuWidth = Math.min(340, viewportWidth - margin * 2);
    const width = Math.max(rect.width, minMenuWidth);
    const maxLeft = viewportLeft + viewportWidth - width - margin;
    const left = Math.max(viewportLeft + margin, Math.min(rect.left, maxLeft));

    setMenuStyle({
      top: openUp ? rect.top - gap : rect.bottom + gap,
      left,
      width,
      maxHeight: availableHeight,
      direction: openUp ? "up" : "down",
    });
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) return undefined;
    updatePosition();

    const handleScrollOrResize = () => updatePosition();
    window.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("resize", handleScrollOrResize);
    const vv = window.visualViewport;
    if (vv) {
      vv.addEventListener("resize", handleScrollOrResize);
      vv.addEventListener("scroll", handleScrollOrResize);
    }

    return () => {
      window.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("resize", handleScrollOrResize);
      if (vv) {
        vv.removeEventListener("resize", handleScrollOrResize);
        vv.removeEventListener("scroll", handleScrollOrResize);
      }
    };
  }, [isOpen, updatePosition, filteredOptions.length]);

  useEffect(() => {
    if (!isOpen) return;
    const firstEnabled = filteredOptions.findIndex((opt) => !opt.disabled);
    setActiveIndex(firstEnabled);
  }, [isOpen, filteredOptions]);

  useEffect(() => {
    if (!isOpen || activeIndex < 0 || !menuRef.current) return;
    const el = menuRef.current.querySelector(`[data-option-index="${activeIndex}"]`);
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [isOpen, activeIndex]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleOutside = (event) => {
      if (containerRef.current?.contains(event.target)) return;
      if (menuRef.current?.contains(event.target)) return;
      setIsOpen(false);
      setIsTyping(false);
      setQuery("");
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("touchstart", handleOutside);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("touchstart", handleOutside);
    };
  }, [isOpen]);

  useEffect(() => {
    if (disabled && isOpen) {
      setIsOpen(false);
      setIsTyping(false);
      setQuery("");
    }
  }, [disabled, isOpen]);

  const handleSelect = (option) => {
    if (!option || option.disabled || disabled) return;
    if (onChange) onChange(String(option.value));
    setIsOpen(false);
    setIsTyping(false);
    setQuery("");
    setActiveIndex(-1);
  };

  const handleClear = (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (disabled) return;
    if (value && onChange) {
      onChange("");
    }
    setQuery("");
    setIsTyping(true);
    setIsOpen(true);
    if (inputRef.current) {
      inputRef.current.focus();
    }
  };

  const moveHighlight = (step) => {
    if (!filteredOptions.length) {
      setActiveIndex(-1);
      return;
    }
    let idx = activeIndex;
    for (let i = 0; i < filteredOptions.length; i += 1) {
      idx = (idx + step + filteredOptions.length) % filteredOptions.length;
      if (!filteredOptions[idx].disabled) {
        setActiveIndex(idx);
        return;
      }
    }
    setActiveIndex(-1);
  };

  const handleKeyDown = (event) => {
    if (disabled) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        return;
      }
      moveHighlight(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        return;
      }
      moveHighlight(-1);
    } else if (event.key === "Enter") {
      if (!isOpen) return;
      event.preventDefault();
      const target =
        (activeIndex >= 0 && !filteredOptions[activeIndex]?.disabled
          ? filteredOptions[activeIndex]
          : filteredOptions.find((opt) => !opt.disabled)) || null;
      if (target) {
        handleSelect(target);
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      setIsOpen(false);
      setIsTyping(false);
      setQuery("");
    } else if (event.key === "Tab") {
      setIsOpen(false);
      setIsTyping(false);
      setQuery("");
    }
  };

  const showClear = !disabled && (Boolean(value) || Boolean(isTyping && query));

  const portalMenu =
    isOpen && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            className={`ca-pss-menu ${
              menuStyle.direction === "up" ? "ca-pss-menu--up" : ""
            }`}
            style={{
              top: menuStyle.top,
              left: menuStyle.left,
              width: menuStyle.width,
              maxHeight: menuStyle.maxHeight,
              transform:
                menuStyle.direction === "up" ? "translateY(-100%)" : "none",
            }}
          >
            {filteredOptions.length === 0 ? (
              <div className="ca-pss-empty" role="option" aria-disabled="true" aria-selected="false">
                {emptyText}
              </div>
            ) : (
              filteredOptions.map((option, index) => {
                const isSelected = String(option.value) === String(value);
                const isActive = index === activeIndex && !option.disabled;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    data-option-index={index}
                    aria-selected={isSelected}
                    aria-disabled={Boolean(option.disabled)}
                    disabled={Boolean(option.disabled)}
                    className={`ca-pss-option ${
                      isSelected ? "selected" : ""
                    } ${isActive ? "active" : ""} ${
                      option.disabled ? "disabled" : ""
                    }`}
                    onMouseEnter={() => {
                      if (!option.disabled) setActiveIndex(index);
                    }}
                    onMouseDown={(event) => {
                      event.preventDefault();
                    }}
                    onClick={() => handleSelect(option)}
                  >
                    <div className="ca-pss-option-main">
                      <span className="ca-pss-option-name">
                        {option.bgmiName || option.label}
                      </span>
                      <span className="ca-pss-option-meta mono">
                        BGMI ID: {option.bgmiId || "N/A"}
                      </span>
                    </div>
                    {option.disabled && option.disabledReason ? (
                      <span className="ca-pss-option-badge">
                        {option.disabledReason}
                      </span>
                    ) : isSelected ? (
                      <span className="ca-pss-option-badge ca-pss-option-badge--selected">
                        Selected
                      </span>
                    ) : null}
                  </button>
                );
              })
            )}
          </div>,
          document.body
        )
      : null;

  return (
    <div
      ref={containerRef}
      className={`ca-pss ${isOpen ? "open" : ""} ${disabled ? "disabled" : ""}`}
    >
      <span className="ca-pss-icon" aria-hidden="true">
        <IconSearch size={14} />
      </span>
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={isOpen}
        aria-autocomplete="list"
        aria-controls={isOpen ? listboxId : undefined}
        autoComplete="off"
        spellCheck="false"
        disabled={disabled}
        className="ca-input ca-pss-input"
        placeholder={placeholder}
        value={displayValue}
        onFocus={() => {
          if (disabled) return;
          setIsOpen(true);
          if (!isTyping && selectedOption) {
            setQuery("");
          }
        }}
        onChange={(event) => {
          if (disabled) return;
          setIsTyping(true);
          setQuery(event.target.value);
          setIsOpen(true);
        }}
        onKeyDown={handleKeyDown}
        onBlur={() => {
          // Close slightly deferred only if focus didn't land inside menu
          setTimeout(() => {
            if (
              menuRef.current &&
              menuRef.current.contains(document.activeElement)
            ) {
              return;
            }
            if (
              containerRef.current &&
              containerRef.current.contains(document.activeElement)
            ) {
              return;
            }
            setIsOpen(false);
            setIsTyping(false);
            setQuery("");
          }, 120);
        }}
      />
      {showClear && (
        <button
          type="button"
          className="ca-pss-clear"
          aria-label="Clear selected player"
          onMouseDown={(event) => event.preventDefault()}
          onClick={handleClear}
        >
          <IconClose size={13} />
        </button>
      )}
      {portalMenu}
    </div>
  );
};

export default PlayerSearchSelect;
