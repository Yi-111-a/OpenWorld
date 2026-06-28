import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { worldxWoodAssets } from "../../theme/worldx-wood-assets";
import { NineSliceFrame } from "./NineSliceFrame";
import { PixelTooltip } from "./PixelTooltip";
import "./ItemSlot.css";

export interface ItemSlotProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> {
  icon?: ReactNode;
  quantity?: number;
  selected?: boolean;
  disabled?: boolean;
  empty?: boolean;
  tooltip?: ReactNode;
  /** Required for assistive tech (slots are otherwise opaque). */
  "aria-label": string;
  size?: number;
}

const SLOTS = worldxWoodAssets.shop;

/** Inventory/goods slot built on the normalised slot-state art. */
export const ItemSlot = forwardRef<HTMLButtonElement, ItemSlotProps>(
  function ItemSlot(
    {
      icon,
      quantity,
      selected = false,
      disabled = false,
      empty = false,
      tooltip,
      size = 56,
      className = "",
      ...rest
    },
    ref,
  ) {
    const asset = disabled
      ? SLOTS.itemSlotDisabled
      : selected
        ? SLOTS.itemSlotSelected
        : empty
          ? SLOTS.itemSlotEmpty
          : SLOTS.itemSlotNormal;

    const button = (
      <button
        ref={ref}
        type="button"
        disabled={disabled}
        aria-pressed={selected || undefined}
        className={
          `wx-slot${selected ? " wx-slot--selected" : ""}` +
          (className ? ` ${className}` : "")
        }
        style={{ width: size, height: size }}
        {...rest}
      >
        <NineSliceFrame
          asset={asset}
          className="wx-slot__frame"
          fallbackVariant="wood"
          contentPadding={0}
        >
          <span className="wx-slot__content">
            {icon && <span className="wx-slot__icon">{icon}</span>}
            {typeof quantity === "number" && quantity > 1 && (
              <span className="wx-slot__qty">{quantity}</span>
            )}
          </span>
        </NineSliceFrame>
      </button>
    );

    return tooltip ? (
      <PixelTooltip content={tooltip}>{button}</PixelTooltip>
    ) : (
      button
    );
  },
);
