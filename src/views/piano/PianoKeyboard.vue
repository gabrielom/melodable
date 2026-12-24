<script setup lang="ts">
/**
 * On-screen piano. Geometry comes from `engine/pitch` — the same function the
 * piano-roll renderer uses to align falling notes to their keys, so the
 * keyboard must stay flush (no outer padding/margins) for the columns to line
 * up with the canvas above it.
 */
import { computed } from "vue";
import { keyGeometry, isWhiteKey, normalizeRange } from "@/engine/pitch";
import { PALETTE } from "@/engine/theme";
import { useSettings } from "@/stores/settings";
import type { RatingPop } from "@/composables/useTrainer";
import { noteNameIn, whiteKeyDegree } from "@/engine/notation";

const settings = useSettings();
/** Rating colours follow the active theme. */
const palette = computed(() => PALETTE[settings.theme]);

const props = withDefaults(
  defineProps<{
    lowNote?: number;
    highNote?: number;
    /** midi note -> velocity (0-127) for currently-held notes */
    active: Map<number, number>;
    /** transient rating flashes from the scorer (lane === pitch) */
    pops?: RatingPop[];
    /** The pitches this lesson actually asks for. Only these are named. */
    used?: number[];
    /**
     * What each of those keys is called, a black key as the lesson writes it
     * — `Eb4` in a piece in three flats, where it used to be `D#4`.
     */
    names?: ReadonlyMap<number, string>;
    /** Stand the keyboard on its side, for the horizontal roll. */
    rotated?: boolean;
    /** Name keys by degree as well as by letter (handoff 11 §1.1). */
    degrees?: boolean;
    /** The key those degrees are counted in, as fifths. */
    keyFifths?: number;
    /**
     * Keys being waited for — NOTE BY NOTE's next notes, on a song's steps
     * screen (turn 14) — ringed in the amber the staff rings them in.
     */
    cued?: readonly number[];
  }>(),
  { lowNote: 48, highNote: 72 },
);

const emit = defineEmits<{
  (e: "noteOn", midi: number, velocity: number): void;
  (e: "noteOff", midi: number): void;
}>();

/**
 * The keys the pointer itself is holding down. A key is let go only by the
 * pointer that pressed it: `pointerleave` fires for every key the mouse
 * merely passes over, and releasing on each of those let go of notes held on
 * the controller — the key went dark under the player's finger and its hold
 * ended in the scorer, for as long as the mouse wandered across the keyboard.
 */
const pressed = new Set<number>();
function press(n: number): void {
  pressed.add(n);
  emit("noteOn", n, 100);
}
function release(n: number): void {
  if (pressed.delete(n)) emit("noteOff", n);
}

const range = computed(() => normalizeRange(props.lowNote, props.highNote));

const allNotes = computed(() => {
  const [lo, hi] = range.value;
  return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
});

const whiteNotes = computed(() => allNotes.value.filter(isWhiteKey));
const blackNotes = computed(() => allNotes.value.filter((n) => !isWhiteKey(n)));

/** Percentage-based widths keep the keyboard responsive and canvas-aligned. */
const whiteWidth = computed(() => 100 / whiteNotes.value.length);

/**
 * Black keys ride the white-key axis, which is horizontal normally and
 * vertical when the keyboard is rotated. Same geometry either way — only
 * which pair of properties it lands on changes.
 */
function blackStyle(n: number) {
  const [lo] = range.value;
  const g = keyGeometry(n, lo, whiteWidth.value);
  return props.rotated
    ? { bottom: `${g.x}%`, height: `${g.width}%` }
    : { left: `${g.x}%`, width: `${g.width}%` };
}

/**
 * The degree written at the near edge of a white key.
 *
 * Every white key gets one, used by the lesson or not: the column is a *scale*
 * when you are reading degrees, and a gap in it would be a hole in the scale
 * rather than a key nobody plays. The note name is untouched and still marks
 * only the keys the lesson asks for — it is the key you physically press, and
 * that does not stop being true because you are counting degrees.
 *
 * Rotated only. Standing up, a white key is 14px wide with the note name
 * already in it, and no frame draws a second label there.
 */
const degreeDigit = (n: number): string => String(whiteKeyDegree(n, props.keyFifths ?? 0));

/** A used key's name: as the lesson writes it, else as its key would. */
const labelOf = (n: number): string =>
  props.names?.get(n) ?? noteNameIn(n, props.keyFifths ?? 0);

const flashColor = (n: number): string | null => {
  const pop = props.pops?.find((p) => p.lane === n);
  return pop ? palette.value.rating[pop.rating] : null;
};

/**
 * Melodics names the targets, not the instrument: only the pitches the lesson
 * uses are labelled and edge-lit, so the player reads four keys rather than a
 * full nameplate. Derived from the lesson, so an imported clip highlights
 * whatever it happens to contain.
 */
const usedSet = computed(() => new Set(props.used ?? []));
const isUsed = (n: number) => usedSet.value.has(n);
const isCued = (n: number) => props.cued?.includes(n) ?? false;
</script>

<template>
  <div class="keyboard" :class="{ rotated, degrees }">
    <!-- white keys -->
    <button
      v-for="n in whiteNotes"
      :key="n"
      class="white"
      :class="{ on: active.has(n), used: isUsed(n), cued: isCued(n) }"
      :style="flashColor(n) ? { boxShadow: `inset 0 0 0 2px ${flashColor(n)}, 0 0 16px ${flashColor(n)}` } : {}"
      @pointerdown.prevent="press(n)"
      @pointerup="release(n)"
      @pointerleave="release(n)"
      @pointercancel="release(n)"
    >
      <span v-if="degrees && rotated" class="deg">{{ degreeDigit(n) }}</span>
      <span v-if="isUsed(n)" class="label">{{ labelOf(n) }}</span>
    </button>

    <!-- black keys overlaid -->
    <button
      v-for="n in blackNotes"
      :key="n"
      class="black"
      :class="{ on: active.has(n), used: isUsed(n), cued: isCued(n) }"
      :style="[blackStyle(n), flashColor(n) ? { boxShadow: `0 0 0 2px ${flashColor(n)}, 0 0 14px ${flashColor(n)}` } : {}]"
      @pointerdown.prevent="press(n)"
      @pointerup="release(n)"
      @pointerleave="release(n)"
      @pointercancel="release(n)"
    >
      <span v-if="isUsed(n)" class="label black-label">{{ labelOf(n) }}</span>
    </button>
  </div>
</template>

<style scoped>
.keyboard {
  position: relative;
  display: flex;
  height: 150px;
  background: var(--gutter);
  overflow: hidden;
}
/*
 * Rotated: the same geometry, turned a quarter turn so each key lines up with
 * its own semitone row. `keyGeometry` still drives it — the roll and the
 * keyboard must never derive positions separately.
 */
.keyboard.rotated {
  width: 56px;
  height: auto;
  align-self: stretch;
  flex: none;
  flex-direction: column-reverse;
}
.keyboard.rotated .white {
  border-radius: 0 5px 5px 0;
  align-items: center;
  justify-content: flex-start;
  padding: 0 0 0 4px;
}
.keyboard.rotated .white.used { box-shadow: inset -3px 0 0 var(--key-mark); }
.keyboard.rotated .black {
  top: auto;
  left: 0;
  width: 62%;
  height: auto;
  border-radius: 0 5px 5px 0;
  align-items: center;
  justify-content: flex-start;
}
.keyboard.rotated .black.used {
  box-shadow: inset -3px 0 0 var(--key-mark), 3px 0 6px rgba(0, 0, 0, 0.6);
}
.keyboard.rotated .black-label {
  position: static;
  text-align: left;
  padding-left: 4px;
}
.white {
  position: relative;
  flex: 1;
  background: linear-gradient(180deg, #f2f4f7 0%, #dfe3e9 92%, #c6ccd4 100%);
  border: 1px solid #0b0d11;
  border-radius: 0 0 5px 5px;
  cursor: pointer;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding-bottom: 7px;
  transition: background 0.06s, box-shadow 0.06s;
}
/* Both at once, at opposite ends of the tile: the degree at the outer edge,
   the note name pushed to the edge facing the roll. The name stays because it
   is still the key you physically press, and that does not stop being true
   because you are counting degrees (handoff 11 §1.1). */
.keyboard.rotated.degrees .white { justify-content: flex-end; padding: 0 6px 0 0; }
.keyboard.rotated .deg {
  position: absolute;
  left: 6px;
  font-family: var(--mono);
  font-size: 8px;
  color: #7b838f;
  pointer-events: none;
}
.keyboard.rotated .white.used .deg { color: var(--key-mark); }
.keyboard.rotated .white.on .deg { color: #2a1a02; }

/* Target keys carry the same amber as a held key: an inset edge on the side
   facing the roll, plus the pitch name. */
.white.used { box-shadow: inset 0 3px 0 var(--key-mark); }
.white.used .label { color: var(--key-mark); font-weight: 500; }
.white.on {
  background: linear-gradient(180deg, #ffd79a 0%, var(--key-mark) 100%);
  box-shadow: none;
}
.white.on .label { color: #2a1a02; }
.label {
  font-family: var(--mono);
  font-size: 8px;
  color: #7b838f;
  pointer-events: none;
}
.black {
  position: absolute;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  top: 0;
  height: 62%;
  background: linear-gradient(180deg, #2b3038 0%, #14171c 88%, #0a0c0f 100%);
  border: 1px solid #05070a;
  border-radius: 0 0 5px 5px;
  cursor: pointer;
  z-index: 2;
  box-shadow: 0 3px 6px rgba(0, 0, 0, 0.6);
  transition: background 0.06s, box-shadow 0.06s;
}
.black.used { box-shadow: inset 0 3px 0 var(--key-mark), 0 3px 6px rgba(0, 0, 0, 0.6); }
.black.used .label { color: var(--key-mark); }
.black.on {
  background: linear-gradient(180deg, #ffd79a 0%, var(--key-mark) 100%);
}
.black.on .label { color: #2a1a02; }
.black-label {
  position: absolute;
  bottom: 5px;
  left: 0;
  right: 0;
  text-align: center;
  font-size: 8px;
}
/* Waited for: ringed all round, held down or not — a chord's keys keep
   theirs until the last of them is struck. After every other state so that
   it wins over each of them. */
.keyboard .white.cued { box-shadow: inset 0 0 0 2.5px var(--led1); }
.keyboard .black.cued { box-shadow: inset 0 0 0 2.5px var(--led1), 0 3px 6px rgba(0, 0, 0, 0.6); }
</style>
