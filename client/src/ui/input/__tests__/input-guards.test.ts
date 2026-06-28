import { describe, it, expect, afterEach } from "vitest";
import {
  isEditableTarget,
  isModalInteractionActive,
  shouldBlockPhaserKeyboard,
  shouldIgnoreGameShortcut,
} from "../input-guards";

function el(html: string): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = html;
  return host.firstElementChild as HTMLElement;
}

describe("isEditableTarget", () => {
  it("detects text-entry elements", () => {
    expect(isEditableTarget(el('<input type="text" />'))).toBe(true);
    expect(isEditableTarget(el("<textarea></textarea>"))).toBe(true);
    expect(isEditableTarget(el("<select></select>"))).toBe(true);
    expect(isEditableTarget(el('<div contenteditable="true"></div>'))).toBe(true);
    expect(isEditableTarget(el('<div role="textbox"></div>'))).toBe(true);
    expect(isEditableTarget(el('<div data-wx-input-capture="true"></div>'))).toBe(true);
  });

  it("detects editable ancestors", () => {
    const wrap = el('<div data-wx-input-capture="true"><span id="inner">x</span></div>');
    document.body.appendChild(wrap);
    expect(isEditableTarget(wrap.querySelector("#inner"))).toBe(true);
    wrap.remove();
  });

  it("is false for non-text controls and canvas", () => {
    expect(isEditableTarget(el('<input type="button" />'))).toBe(false);
    expect(isEditableTarget(el('<input type="checkbox" />'))).toBe(false);
    expect(isEditableTarget(el("<button>x</button>"))).toBe(false);
    expect(isEditableTarget(el("<canvas></canvas>"))).toBe(false);
    expect(isEditableTarget(el("<div>x</div>"))).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });
});

describe("shouldBlockPhaserKeyboard", () => {
  const ev = (key: string, target: EventTarget) =>
    ({ key, target }) as unknown as KeyboardEvent;

  it("blocks movement keys only while a text field is focused", () => {
    const input = el('<input type="text" />');
    expect(shouldBlockPhaserKeyboard(ev("w", input))).toBe(true);
    expect(shouldBlockPhaserKeyboard(ev("ArrowUp", input))).toBe(true);
    expect(shouldBlockPhaserKeyboard(ev("q", input))).toBe(false); // not a movement key
    const div = el("<div>x</div>");
    expect(shouldBlockPhaserKeyboard(ev("w", div))).toBe(false); // not editable
  });

  it("shouldIgnoreGameShortcut tracks editable focus", () => {
    expect(shouldIgnoreGameShortcut(ev("f", el('<input type="text" />')))).toBe(true);
    expect(shouldIgnoreGameShortcut(ev("f", el("<canvas></canvas>")))).toBe(false);
  });
});

describe("isModalInteractionActive", () => {
  afterEach(() => {
    document.querySelectorAll(".wx-modal-overlay, .wx-drawer-overlay").forEach((n) => n.remove());
  });

  it("is true when a modal overlay is mounted", () => {
    expect(isModalInteractionActive()).toBe(false);
    const o = document.createElement("div");
    o.className = "wx-modal-overlay";
    document.body.appendChild(o);
    expect(isModalInteractionActive()).toBe(true);
  });

  it("is true for a drawer overlay too", () => {
    const o = document.createElement("div");
    o.className = "wx-drawer-overlay";
    document.body.appendChild(o);
    expect(isModalInteractionActive()).toBe(true);
  });
});
