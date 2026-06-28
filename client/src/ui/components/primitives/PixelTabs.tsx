import { useRef, type ReactNode } from "react";
import "./PixelTabs.css";

export interface PixelTabItem {
  id: string;
  label: ReactNode;
  disabled?: boolean;
  content?: ReactNode;
}

export interface PixelTabsProps {
  items: PixelTabItem[];
  value: string;
  onChange: (id: string) => void;
  "aria-label"?: string;
  className?: string;
}

/** ARIA tablist with arrow/Home/End navigation and automatic activation. */
export function PixelTabs({
  items,
  value,
  onChange,
  "aria-label": ariaLabel,
  className = "",
}: PixelTabsProps) {
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const enabled = items.filter((t) => !t.disabled);

  const focusAndSelect = (id: string) => {
    onChange(id);
    requestAnimationFrame(() => tabRefs.current[id]?.focus());
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (enabled.length === 0) return;
    const idx = enabled.findIndex((t) => t.id === value);
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      focusAndSelect(enabled[(idx + 1 + enabled.length) % enabled.length].id);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      focusAndSelect(enabled[(idx - 1 + enabled.length) % enabled.length].id);
    } else if (e.key === "Home") {
      e.preventDefault();
      focusAndSelect(enabled[0].id);
    } else if (e.key === "End") {
      e.preventDefault();
      focusAndSelect(enabled[enabled.length - 1].id);
    }
  };

  const active = items.find((t) => t.id === value);

  return (
    <div className={`wx-tabs ${className}`}>
      <div
        className="wx-tabs__list"
        role="tablist"
        aria-label={ariaLabel}
        onKeyDown={onKeyDown}
      >
        {items.map((t) => {
          const selected = t.id === value;
          return (
            <button
              key={t.id}
              ref={(el) => {
                tabRefs.current[t.id] = el;
              }}
              type="button"
              role="tab"
              id={`wx-tab-${t.id}`}
              aria-selected={selected}
              aria-controls={`wx-tabpanel-${t.id}`}
              aria-disabled={t.disabled || undefined}
              tabIndex={selected ? 0 : -1}
              className={
                `wx-tabs__tab${selected ? " wx-tabs__tab--active" : ""}` +
                (t.disabled ? " wx-tabs__tab--disabled" : "")
              }
              disabled={t.disabled}
              onClick={() => !t.disabled && onChange(t.id)}
            >
              <span className="wx-tabs__tab-label">{t.label}</span>
            </button>
          );
        })}
      </div>
      {active?.content !== undefined && (
        <div
          className="wx-tabs__panel"
          role="tabpanel"
          id={`wx-tabpanel-${active.id}`}
          aria-labelledby={`wx-tab-${active.id}`}
          tabIndex={0}
        >
          {active.content}
        </div>
      )}
    </div>
  );
}
