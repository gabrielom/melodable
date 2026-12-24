<script setup lang="ts">
/**
 * Compact MIDI device control for the transport bar: a button showing the
 * connected device, opening a menu of available ports plus rescan/disconnect.
 */
import { computed, onMounted, onUnmounted, ref } from "vue";

const props = defineProps<{
  open: boolean;
  ports: string[];
  connectedIndex: number | null;
  connectedName: string;
  /** A device that went while it was open, waited for by name (16d); empty when none. */
  gone: string;
  busy: boolean;
  error: string;
}>();

const emit = defineEmits<{
  (e: "refresh"): void;
  (e: "connect", index: number): void;
  (e: "disconnect"): void;
  (e: "toggle"): void;
  (e: "close"): void;
}>();

const root = ref<HTMLElement | null>(null);

/**
 * A device that has gone keeps its name on the chip, with its light off
 * (handoff 16d): the chip says which device the app is waiting for, and that
 * it is not there. The light is the connection and nothing else.
 */
const label = computed(() => {
  if (props.connectedIndex !== null) return props.connectedName.toUpperCase();
  if (props.gone) return props.gone.toUpperCase();
  return props.ports.length ? "SELECT DEVICE" : "NO DEVICE";
});

const tip = computed(() => {
  if (props.connectedIndex !== null) return `Connected: ${props.connectedName}`;
  if (props.gone) return `${props.gone} was unplugged. It reconnects by itself when it is back.`;
  return "Choose a MIDI input";
});

function toggle() {
  if (!props.open) emit("refresh");
  emit("toggle");
}

function pick(i: number) {
  emit("connect", i);
  emit("close");
}

function onDocPointer(e: PointerEvent) {
  if (props.open && root.value && !root.value.contains(e.target as Node)) emit("close");
}
function onKey(e: KeyboardEvent) {
  if (e.key === "Escape") emit("close");
}

onMounted(() => {
  document.addEventListener("pointerdown", onDocPointer);
  window.addEventListener("keydown", onKey);
});
onUnmounted(() => {
  document.removeEventListener("pointerdown", onDocPointer);
  window.removeEventListener("keydown", onKey);
});
</script>

<template>
  <div ref="root" class="wrap">
    <button
      class="trigger"
      :class="{ live: connectedIndex !== null, open }"
      :data-tip="tip"
      @click="toggle"
    >
      <i class="dot" />
      <span class="name label">{{ label }}</span>
      <span class="chev">{{ open ? "▴" : "▾" }}</span>
    </button>

    <div v-if="open" class="menu" role="menu" data-tauri-drag-region="false">
      <div class="mhead">
        <span>MIDI INPUT</span>
        <button class="rescan" :disabled="busy" @click="emit('refresh')">
          {{ busy ? "scanning…" : "rescan" }}
        </button>
      </div>

      <p v-if="error" class="err">{{ error }}</p>
      <p v-else-if="gone" class="empty">
        {{ gone }} was unplugged. It reconnects by itself when you plug it back
        in{{ ports.length ? ", or pick another below" : "" }}.
      </p>
      <p v-else-if="!ports.length" class="empty">
        No devices found. Plug in your controller and hit rescan.
      </p>

      <button
        v-for="(p, i) in ports"
        :key="i"
        class="item"
        :class="{ on: i === connectedIndex }"
        role="menuitem"
        @click="pick(i)"
      >
        <i class="tick">{{ i === connectedIndex ? "●" : "" }}</i>
        <span class="pname">{{ p }}</span>
      </button>

      <button
        v-if="connectedIndex !== null"
        class="item disconnect"
        @click="emit('disconnect'); emit('close')"
      >
        <i class="tick" /><span>Disconnect</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
/*
 * `inline-flex`, not the default block. As a block this wrapper laid its
 * button out on a text baseline, so the line box added descender space under
 * it: 22px tall for a 20px control, and the button rode 1px below every other
 * control in the bar. The volume wrapper next door already does this, which
 * is why only this one drifted.
 */
/* Shrinks before the lesson title does (handoff 11 §3.2): under width
   pressure the device *name* is the first thing that may give, and a higher
   shrink factor is what puts it ahead of the title in that queue. Never below
   46px, which still shows the connection LED and the caret — the two parts
   that are a control rather than a label.

   No `overflow: hidden` here, ever. The menu hangs off this wrapper — it is
   the positioning parent — so clipping the wrapper to its own 20px box
   deletes the dropdown outright and the control reads as simply broken. The
   trigger below clips its own label, which is the only thing that needed
   clipping. */
.wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  flex: 0 2 auto;
  min-width: 46px;
}

/* Face chip: 20px like every other bar control, LED dot showing connection. */
.trigger {
  height: 20px;
  /* Sized so "SELECT DEVICE" — the longest label the control writes itself —
     is never ellipsised. Measured at 116px for the 8.5px mono with its 1.1px
     tracking; 112px clipped it by 4px. Port names longer than this still
     ellipsise, which is the point: the chip has a fixed cost in the bar's
     width budget, and a device can be called anything. */
  max-width: 116px;
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 7px;
  border: none;
  border-radius: var(--r-field);
  background: var(--face);
  box-shadow: var(--outline);
  color: var(--txt2);
  font-family: var(--mono);
  font-size: 8.5px;
  font-weight: 500;
  letter-spacing: 1.1px;
  cursor: pointer;
}
.trigger:hover { background: var(--hover); color: var(--txt); }

/* Connected: the port name reads at full strength. This must come *before*
   the open state — `.trigger.live` and `.trigger.open` have equal specificity,
   so whichever is declared last wins, and on light `--txt` is near-black while
   the open chip is dark: a connected device's name vanished into the chip the
   moment you opened the menu. Dark got away with it only because `--txt` and
   `--active-txt` happen to be the same value there. */
.trigger.live { color: var(--txt); }

/* Open wins over both hover and live — the chip inverts, so everything on it
   has to switch with it. The dot is the exception: it stays the connection
   LED, because that is what it means. */
.trigger.open { background: var(--active); color: var(--active-txt); }
.trigger.open .chev { color: var(--active-txt); }
.trigger:focus-visible { outline: 1px solid var(--head); outline-offset: 1px; }

.dot {
  width: 4px;
  height: 4px;
  flex: none;
  border-radius: 50%;
  background: var(--txt3);
}
.trigger.live .dot { background: var(--led0); }

.name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.chev { flex: none; font-size: 6.5px; color: var(--txt3); }

/* Menu — one surface, hairline outline, 12.5px sans rows. */
.menu {
  position: absolute;
  top: 25px;
  right: 0;
  z-index: 40;
  width: 258px;
  padding: 4px;
  border-radius: var(--r-field);
  background: var(--gutter);
  box-shadow: inset 0 0 0 1px var(--hair), 0 12px 30px #00000055;
}

.mhead {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 8px 5px;
  font-family: var(--mono);
  font-size: 8.5px;
  font-weight: 500;
  letter-spacing: 1.1px;
  color: var(--txt3);
}
.rescan {
  border: none;
  background: none;
  color: var(--head);
  font-family: var(--mono);
  font-size: 8.5px;
  cursor: pointer;
}
.rescan:disabled { color: var(--txt3); cursor: default; }

.err,
.empty {
  margin: 0;
  padding: 6px 8px 8px;
  font-size: 12px;
  line-height: 1.45;
  color: var(--txt2);
}
.err { color: var(--stop); }

.item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border: none;
  border-radius: var(--r-item);
  background: none;
  color: var(--txt2);
  font-family: var(--sans);
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
}
.item:hover { background: var(--hover); }
.item.on { background: var(--active); color: var(--active-txt); }
.item.on .tick { color: var(--active-txt); }
.tick { width: 10px; flex: none; font-size: 8px; font-style: normal; color: var(--head); }
.pname { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.disconnect { color: var(--stop); }
</style>
