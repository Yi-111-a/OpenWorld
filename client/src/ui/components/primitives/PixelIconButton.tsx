import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { PixelTooltip } from "./PixelTooltip";
import "./PixelIconButton.css";

export interface PixelIconButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type" | "aria-label"> {
  /** Required: an icon button must be explained to assistive tech. */
  "aria-label": string;
  icon: ReactNode;
  size?: "sm" | "md" | "lg";
  variant?: "wood" | "ghost" | "danger";
  tooltip?: string;
  type?: "button" | "submit" | "reset";
}

/** Square icon button (≥36px hit area). Always labelled; optional tooltip. */
export const PixelIconButton = forwardRef<HTMLButtonElement, PixelIconButtonProps>(
  function PixelIconButton(
    {
      icon,
      size = "md",
      variant = "wood",
      tooltip,
      type = "button",
      className = "",
      disabled,
      ...rest
    },
    ref,
  ) {
    const button = (
      <button
        ref={ref}
        type={type}
        disabled={disabled}
        className={
          `wx-iconbtn wx-iconbtn--${size} wx-iconbtn--${variant}` +
          (className ? ` ${className}` : "")
        }
        {...rest}
      >
        <span className="wx-iconbtn__glyph">{icon}</span>
      </button>
    );
    if (tooltip) {
      return (
        <PixelTooltip content={tooltip}>
          {button}
        </PixelTooltip>
      );
    }
    return button;
  },
);
