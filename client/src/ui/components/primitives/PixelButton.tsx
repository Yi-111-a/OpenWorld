import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import "./PixelButton.css";

export type PixelButtonVariant =
  | "primary"
  | "secondary"
  | "danger"
  | "wood"
  | "ghost"
  | "text";
export type PixelButtonSize = "sm" | "md" | "lg";

export interface PixelButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> {
  variant?: PixelButtonVariant;
  size?: PixelButtonSize;
  loading?: boolean;
  icon?: ReactNode;
  iconPosition?: "left" | "right";
  fullWidth?: boolean;
  type?: "button" | "submit" | "reset";
  children?: ReactNode;
}

/**
 * Wood-themed button. Stays a real <button> for native semantics/keyboard.
 * States (hover/active/disabled/focus) are CSS — pressed uses translateY +
 * inset shadow. Label and icon are DOM content (never baked into an image).
 */
export const PixelButton = forwardRef<HTMLButtonElement, PixelButtonProps>(
  function PixelButton(
    {
      variant = "primary",
      size = "md",
      loading = false,
      icon,
      iconPosition = "left",
      fullWidth = false,
      type = "button",
      disabled,
      className = "",
      children,
      onClick,
      ...rest
    },
    ref,
  ) {
    const isDisabled = disabled || loading;
    return (
      <button
        ref={ref}
        type={type}
        className={
          `wx-btn wx-btn--${variant} wx-btn--${size}` +
          (fullWidth ? " wx-btn--full" : "") +
          (loading ? " wx-btn--loading" : "") +
          (className ? ` ${className}` : "")
        }
        disabled={isDisabled}
        aria-busy={loading || undefined}
        onClick={(e) => {
          if (isDisabled) return;
          onClick?.(e);
        }}
        {...rest}
      >
        {loading && <span className="wx-btn__spinner wx-spin" aria-hidden="true" />}
        <span className="wx-btn__body" data-loading={loading || undefined}>
          {icon && iconPosition === "left" && (
            <span className="wx-btn__icon">{icon}</span>
          )}
          {children != null && <span className="wx-btn__label">{children}</span>}
          {icon && iconPosition === "right" && (
            <span className="wx-btn__icon">{icon}</span>
          )}
        </span>
      </button>
    );
  },
);
