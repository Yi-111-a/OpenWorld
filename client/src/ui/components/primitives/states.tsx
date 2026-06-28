import type { ReactNode } from "react";
import { PixelButton } from "./PixelButton";
import "./states.css";

interface BaseStateProps {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  className?: string;
}

/** Neutral "nothing here" placeholder. Text supplied by the caller (i18n). */
export function EmptyState({ icon, title, description, className = "" }: BaseStateProps) {
  return (
    <div className={`wx-state ${className}`} role="status">
      {icon && <div className="wx-state__icon">{icon}</div>}
      <p className="wx-state__title">{title}</p>
      {description && <p className="wx-state__desc">{description}</p>}
    </div>
  );
}

export interface LoadingStateProps extends BaseStateProps {
  /** Defaults to true; renders the spinner. */
  spinner?: boolean;
}

export function LoadingState({
  icon,
  title,
  description,
  spinner = true,
  className = "",
}: LoadingStateProps) {
  return (
    <div className={`wx-state ${className}`} role="status" aria-busy="true">
      {spinner ? (
        <div className="wx-state__spinner wx-spin" aria-hidden="true" />
      ) : (
        icon && <div className="wx-state__icon">{icon}</div>
      )}
      <p className="wx-state__title">{title}</p>
      {description && <p className="wx-state__desc">{description}</p>}
    </div>
  );
}

export interface ErrorStateProps extends BaseStateProps {
  retryLabel?: string;
  onRetry?: () => void;
}

export function ErrorState({
  icon,
  title,
  description,
  retryLabel,
  onRetry,
  className = "",
}: ErrorStateProps) {
  return (
    <div className={`wx-state wx-state--error ${className}`} role="alert">
      {icon && <div className="wx-state__icon">{icon}</div>}
      <p className="wx-state__title">{title}</p>
      {description && <p className="wx-state__desc">{description}</p>}
      {onRetry && retryLabel && (
        <PixelButton variant="secondary" size="sm" onClick={onRetry}>
          {retryLabel}
        </PixelButton>
      )}
    </div>
  );
}
