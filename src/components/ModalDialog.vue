<script setup lang="ts">
/**
 * The shell the import and calibration dialogs share: the backdrop, the
 * sheet, its kicker and ✕, and the footer their buttons stand in. A dialog
 * hands it a title, a body and its buttons (`#actions`) and says nothing of
 * the keyboard — closing on Escape or a click on the backdrop, keeping Tab
 * inside and taking focus in and back are all here. Each dialog carried its
 * own copy of every line of it, kept in step by hand.
 */
import { onMounted, onUnmounted, ref } from "vue";
import { useFocusOnOpen, useFocusTrap } from "@/composables/useFocusTrap";

defineProps<{
  /** The dialog's name: its kicker, in capitals, and what a screen reader calls it. */
  title: string;
}>();
const emit = defineEmits<{ (e: "close"): void }>();

function onKey(e: KeyboardEvent) {
  if (e.key === "Escape") {
    e.preventDefault();
    emit("close");
  }
}

/**
 * Focus starts on the panel and comes back to whatever opened the dialog
 * (M7's focus pass): opening a modal and leaving focus on the page behind it
 * strands a keyboard user outside the thing they just opened. `aria-modal`
 * marks the page behind inert for a screen reader but does nothing to the
 * Tab key, so the trap does that part.
 */
const panel = ref<HTMLElement | null>(null);

useFocusTrap(panel);
// The panel itself rather than the first control: it carries the dialog's
// accessible name, so a screen reader announces what opened before what is
// in it, and Tab from here reaches the controls in order.
useFocusOnOpen(() => panel.value);

onMounted(() => window.addEventListener("keydown", onKey));
onUnmounted(() => window.removeEventListener("keydown", onKey));
</script>

<template>
  <Teleport to="body">
    <div class="backdrop" @click.self="emit('close')">
      <div ref="panel" class="panel" role="dialog" aria-modal="true" :aria-label="title" tabindex="-1">
        <header class="head">
          <div class="kicker">{{ title.toUpperCase() }}</div>
          <button class="close" aria-label="Close" @click="emit('close')">✕</button>
        </header>
        <slot />
        <footer class="foot"><slot name="actions" /></footer>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: grid;
  place-items: center;
  background: #00000088;
}
/* A sheet, like the summary: part of the window rather than a floating card. */
.panel {
  width: 460px;
  max-width: calc(100% - 32px);
  max-height: calc(100% - 48px);
  display: flex;
  flex-direction: column;
  border-radius: var(--r-field);
  background: var(--gutter);
  box-shadow: inset 0 0 0 1px var(--hair), 0 24px 60px #00000066;
  overflow: hidden;
}

.panel:focus {
  outline: none;
}

.head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 14px;
  height: 34px;
  border-bottom: 1px solid var(--hair);
}
.kicker {
  font-family: var(--mono);
  font-size: 8.5px;
  font-weight: 500;
  letter-spacing: 1.1px;
  color: var(--head);
}
.close {
  border: none;
  background: none;
  padding: 0;
  color: var(--txt3);
  font-size: 11px;
  cursor: pointer;
}
.close:hover {
  color: var(--txt);
}

.foot {
  flex: none;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 10px 14px;
  border-top: 1px solid var(--hair);
}
/* The buttons are the dialog's own, handed in through the slots; their look
   is the shell's. */
.panel :deep(.btn) {
  height: 26px;
  padding: 0 12px;
  border: none;
  border-radius: var(--r-field);
  background: none;
  color: var(--txt2);
  font-family: var(--mono);
  font-size: 8.5px;
  font-weight: 500;
  letter-spacing: 1.1px;
  cursor: pointer;
}
.panel :deep(.btn):hover {
  background: var(--hover);
  color: var(--txt);
}
.panel :deep(.btn).primary {
  background: var(--start);
  color: var(--start-txt);
}
.panel :deep(.btn).primary:hover {
  background: var(--start);
}
.panel :deep(.btn):disabled {
  opacity: 0.5;
  cursor: default;
}
</style>
