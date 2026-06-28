import { useTranslation } from "react-i18next";
import type { ReputationInfo } from "../../../types/api";
import { ReputationPriceBadge } from "./ReputationPriceBadge";

// Shop header (Phase 5B): merchant occupation + reputation standing + buyer gold.
export interface ShopHeaderProps {
  occupation?: string;
  gold: number;
  reputation: ReputationInfo | null | undefined;
}

export function ShopHeader({ occupation, gold, reputation }: ShopHeaderProps) {
  const { t } = useTranslation();
  return (
    <header className="wx-shop-header">
      <div className="wx-shop-header__id">
        <span className="wx-shop-occupation">{occupation || t("ui.shop.merchant")}</span>
        <ReputationPriceBadge reputation={reputation} />
      </div>
      <div className="wx-shop-gold" data-testid="shop-gold">
        🪙 {gold}
      </div>
    </header>
  );
}
