/**
 * Pure DOM-manipulation helpers for the character head-label icons
 * (action icon / WX-UX-REQ-006 emotion icon). Extracted out of `CharacterSprite`
 * so they're testable in jsdom without importing "phaser" (which performs
 * canvas feature detection at module-import time and throws under jsdom —
 * see spec/024 §2 test notes). `CharacterSprite` calls these as thin wrappers;
 * behavior here is byte-for-byte what it used to do inline.
 */
export function setIconElementEmoji(el: HTMLElement | null, emoji: string): void {
  if (!el) return;
  el.textContent = emoji;
  el.style.display = emoji ? "inline-block" : "none";
}

export function isIconElementVisible(el: HTMLElement | null): boolean {
  return !!el && el.style.display !== "none" && el.textContent !== "";
}
