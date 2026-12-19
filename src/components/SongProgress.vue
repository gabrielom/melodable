<script setup lang="ts">
/**
 * A song's sections as a stepper, under the run summary's history chart
 * (handoff 14, 11i). One node per section in the song's order — a dot, its
 * label (its place, or the name its song file gave it), its best qualifying
 * run — on a track filled as far as the section the song suggests next.
 *
 * **Every node is a way in.** Nothing is locked; a section is complete once a
 * run at its own tempo reaches the mark, and still to do until then. The
 * section picker says the same things as a list (`SongLightbox`), in the same
 * three states.
 */
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { PASS_PERCENT, pointsToGo, type Step } from "@/engine/course";

const props = defineProps<{
  steps: readonly Step[];
  passedCount: number;
  /** The section offered next — ringed. Null once every section is complete. */
  suggested: number | null;
  /** The section just played. */
  played?: number | null;
  /** That run is what completed it. */
  justPassed?: boolean;
}>();

const emit = defineEmits<{ (e: "step", lessonId: string): void }>();

/**
 * The track runs centre to centre; the fill from the first centre to the
 * suggested section's, or to the last once there is nothing left to suggest.
 */
const n = computed(() => props.steps.length);
const track = computed(() => {
  const edge = 50 / n.value;
  const to = props.suggested ?? n.value - 1;
  return { edge: `${edge}%`, fill: `${(to * 100) / n.value}%` };
});

/**
 * How wide a node may get before the row scrolls. The design's sections share
 * the sheet's width, and up to eight — the most the picker lists without
 * scrolling — still do, exactly as drawn. A song with more, or with names of
 * its own from a song file ("Cm right hand without octaves"), gives each node
 * the room its label needs on two lines at most and lets the row scroll
 * sideways, centred on the section just played, rather than printing labels
 * over each other. Not designed: the frames have five sections.
 */
const LABEL_CHAR = 8.5 * 0.6 + 1.1; // `.label`: 8.5px mono at 0.6em, 1.1px tracking
const NODE_FLOOR = 77; // eight to the sheet's 620px
const NODE_AIR = 10; // between one node's label and the next

/** The width a label needs, broken onto two lines at the best word. */
function twoLines(label: string): number {
  const words = label.split(/\s+/);
  let chars = label.length;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(" ").length;
    const b = words.slice(i).join(" ").length;
    chars = Math.min(chars, Math.max(a, b));
  }
  return chars * LABEL_CHAR;
}
const nodeMin = computed(() =>
  Math.max(NODE_FLOOR, ...props.steps.map((t) => Math.ceil(twoLines(t.label)) + NODE_AIR)),
);

/** The row, when it scrolls: the section just played is put in the middle. */
const rail = ref<HTMLElement | null>(null);
function centrePlayed() {
  const el = rail.value;
  if (!el || el.scrollWidth <= el.clientWidth) return;
  const i = props.played ?? props.suggested ?? 0;
  const node = el.querySelectorAll<HTMLElement>(".node")[i];
  if (node) el.scrollLeft = node.offsetLeft + node.offsetWidth / 2 - el.clientWidth / 2;
}
onMounted(centrePlayed);
watch(
  () => [props.played, props.steps.length],
  () => nextTick(centrePlayed),
);

type Status = { text: string; tone: "quiet" | "ink" | "mark" };
function status(t: Step, i: number): Status {
  if (t.state === "passed") {
    return i === props.played && props.justPassed
      ? { text: "JUST PASSED", tone: "ink" }
      : { text: "PASSED", tone: "quiet" };
  }
  if (t.best !== null) return { text: `${pointsToGo(t.best)} TO GO`, tone: "mark" };
  return { text: "NOT PLAYED", tone: "quiet" };
}
</script>

<template>
  <div class="song">
    <div class="shead">
      <span class="ttl">SONG PROGRESS</span>
      <span class="key"><i />{{ PASS_PERCENT }}% AT FULL TEMPO COMPLETES A PART</span>
      <b class="count num">{{ passedCount }} / {{ steps.length }}</b>
    </div>
    <div ref="rail" class="rail">
      <div
        class="stepper"
        :style="{
          gridTemplateColumns: `repeat(${steps.length}, 1fr)`,
          minWidth: `${steps.length * nodeMin}px`,
        }"
      >
        <i class="track" :style="{ left: track.edge, right: track.edge }" />
        <i class="fill" :style="{ left: track.edge, width: track.fill }" />
        <button
          v-for="(t, i) in steps"
          :key="t.lessonId"
          class="node"
          :class="[t.state, { next: i === suggested }]"
          :aria-label="`Play ${t.title}`"
          @click="emit('step', t.lessonId)"
        >
          <span class="dot">{{ t.state === "passed" ? "✓" : "" }}</span>
          <span class="label">{{ t.label }}</span>
          <span class="result">
            <b class="pct num" :class="{ none: t.best === null }">{{ t.best === null ? "—" : `${Math.round(t.best * 100)}%` }}</b>
            <span class="status" :class="status(t, i).tone">{{ status(t, i).text }}</span>
          </span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/*
 * Two states and a suggestion, and none of them is a rating colour: green,
 * blue and red judge a *run*, and a complete section wearing green would read
 * as one. Complete is the solid mark, the suggestion the amber ring the home
 * screen puts on the card you are on, the rest the to-do hairline.
 */
.song { display: flex; flex-direction: column; gap: 10px; }
.shead { display: flex; align-items: center; gap: 10px; }
.ttl {
  font-family: var(--mono);
  font-size: 8.5px;
  font-weight: 500;
  letter-spacing: 1.1px;
  color: var(--txt3);
}
.key {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-family: var(--mono);
  font-size: 7.5px;
  font-weight: 500;
  letter-spacing: 0.9px;
  color: var(--txt3);
}
.key i { width: 2px; height: 9px; background: var(--led1); }
.count { margin-left: auto; font-size: 13px; font-weight: 400; color: var(--txt); }

/* Scrolls only for a song the sheet cannot hold (`nodeMin`); otherwise the
   stepper fills it exactly as drawn. */
.rail { overflow-x: auto; overflow-y: hidden; }
.stepper { position: relative; display: grid; }
.track { position: absolute; top: 7px; height: 1px; background: var(--hair); }
.fill { position: absolute; top: 6.5px; height: 2px; background: var(--mark); }

.node {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  min-width: 0;
  padding: 0 0 2px;
  border: none;
  border-radius: var(--r-field);
  background: none;
  font: inherit;
  color: inherit;
  cursor: pointer;
}
.node:hover .label { color: var(--txt); text-decoration: underline; text-underline-offset: 2px; }

.dot {
  width: 15px;
  height: 15px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: var(--gutter);
  box-shadow: inset 0 0 0 1px var(--todo);
  transform: scale(0.85);
  font-size: 8px;
  line-height: 1;
  color: var(--mark-ink);
}
.node.passed .dot { background: var(--mark); box-shadow: none; transform: none; }
.node.next .dot { box-shadow: inset 0 0 0 2.5px var(--led1); transform: none; }

/* A name too long for its node takes a second line (`nodeMin` leaves room
   for two at most); the result under it stays level with its neighbours'. */
.label {
  font-family: var(--mono);
  font-size: 8.5px;
  font-weight: 500;
  letter-spacing: 1.1px;
  color: var(--txt2);
  text-align: center;
  overflow-wrap: break-word;
}
.node.passed .label,
.node.next .label { color: var(--txt); }

.result { display: flex; align-items: baseline; gap: 5px; margin-top: auto; white-space: nowrap; }
.pct { font-size: 11px; font-weight: 400; color: var(--txt); }
.pct.none { color: var(--txt3); }
.status {
  font-family: var(--mono);
  font-size: 7.5px;
  font-weight: 500;
  letter-spacing: 0.9px;
}
.status.quiet { color: var(--txt3); }
.status.ink { color: var(--txt); }
.status.mark { color: var(--led1); }
</style>
