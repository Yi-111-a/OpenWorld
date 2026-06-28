import { useTranslation } from "react-i18next";
import type { ReputationInfo } from "../../../types/api";

// Reputation standing badge (Phase 5B). Renders ONLY the server-provided tier +
// label; it never recomputes the score/threshold. The price effect is shown
// separately (in the details panel) from base vs effective unit price.
export interface ReputationPriceBadgeProps {
  reputation: ReputationInfo | null | undefined;
}

export function ReputationPriceBadge({ reputation }: ReputationPriceBadgeProps) {
  const { t } = useTranslation();
  if (!reputation) return null;
  return (
    <span
      className={`wx-shop-rep wx-shop-rep--${reputation.tier}`}
      data-testid="shop-reputation"
      title={t("ui.shop.reputation")}
    >
      {reputation.label}
    </span>
  );
}
