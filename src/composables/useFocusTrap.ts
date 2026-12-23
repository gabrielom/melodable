/**
 * Keep Tab inside a modal (M7's focus pass, and handoff 16g).
 *
 * `aria-modal="true"` tells a screen reader that the rest of the page is inert.
 * It does nothing whatsoever to the Tab key, so without this a keyboard user
 * tabs straight out of the dialog and onto controls sitting behind a backdrop
 * they cannot see past — and then has to tab all the way round to get back.
 *
 * Tab is taken over whole, not only at the ends: each press moves to the next
 * control in the dialog, in the order it is written in. Leaving the middle to
 * the browser was enough for Chromium, but the app runs in WebKit, which by
 * default skips buttons on Tab unless the Mac's Keyboard navigation is on — a
 * dialog made of buttons (the run summary, the song picker) would have had
 * nothing in it for the browser to stop on, and Tab would have gone straight
 * out. And wherever focus is when Tab is pressed — on the panel, on nothing,
 * or behind the scrim — Tab brings it into the dialog, at either end.
 */

import { onMounted, onUnmounted, type Ref } from "vue";

/** Things a browser will hand focus to, minus the ones currently disabled. */
const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

export function useFocusTrap(root: Ref<HTMLElement | null>) {
  function stops(): HTMLElement[] {
    const el = root.value;
    if (!el) return [];
    // `offsetParent` is null for anything display:none, which is how the
    // dialog's own conditional controls come and go mid-run. A control taken
    // out of the order on purpose (`tabindex="-1"`) stays out of it.
    return [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (n) => n.tabIndex >= 0 && (n.offsetParent !== null || n === document.activeElement),
    );
  }

  function onKey(e: KeyboardEvent): void {
    // Option-Tab is WebKit's Tab-to-everything, so it is Tab here too.
    if (e.key !== "Tab" || e.metaKey || e.ctrlKey || !root.value) return;
    e.preventDefault();
    const items = stops();
    if (items.length === 0) {
      // Nothing to move to; keep focus on the panel rather than losing it.
      root.value.focus();
      return;
    }
    const at = items.indexOf(document.activeElement as HTMLElement);
    // From the panel itself, from nothing, or from outside: in at either end.
    const next =
      at < 0
        ? e.shiftKey
          ? items.length - 1
          : 0
        : (at + (e.shiftKey ? items.length - 1 : 1)) % items.length;
    items[next].focus();
  }

  onMounted(() => document.addEventListener("keydown", onKey, true));
  onUnmounted(() => document.removeEventListener("keydown", onKey, true));
}

/**
 * Focus into a dialog as it opens, and back where it was as it closes — the
 * import and calibration dialogs' own pattern, for the screens that open by
 * themselves. `first` is what takes it; with nothing there it stays put.
 */
export function useFocusOnOpen(first: () => HTMLElement | null | undefined) {
  let returnTo: HTMLElement | null = null;
  onMounted(() => {
    returnTo = document.activeElement as HTMLElement | null;
    first()?.focus();
  });
  onUnmounted(() => {
    // Gone with the screen it was on (a home card, say): nowhere to go back to.
    if (returnTo?.isConnected) returnTo.focus();
  });
}
