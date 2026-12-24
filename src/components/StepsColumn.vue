<script setup lang="ts">
/**
 * A song's steps, as a column down the right of the trainer (turn 14 of the
 * design canvas, 14a and 14h): every step a card, in the order the song is
 * learned, the one on screen lit and centred, the song's suggestion ringed in
 * amber. Opening a song puts it up beside the step written out; a run hides
 * it, and ✕ or the end of the run bring it back.
 *
 * Nothing is locked: any card opens its step. The header counts the parts
 * passed, as the picker and the stepper did — the user had the numbered rail
 * beside the cards taken out (23 Dec 2026), the count and the cards already
 * saying what it said.
 */
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { PASS_PERCENT } from "@/engine/course";
import type { StepCard } from "@/components/steps";

const props = defineProps<{
  /** `STEPS` for a song file's own named steps, `PARTS` for a song whose file names none. */
  label: string;
  /** Parts passed, of how many. */
  passed: number;
  total: number;
  cards: readonly StepCard[];
  /** The card on screen, by its place in `cards`. */
  selected: number;
  /** The card the last run passed, while its results are up. */
  justPassed: number | null;
  /** What the bar's ✕ does from here, for the hint under START. */
  back: string;
}>();

const emit = defineEmits<{
  (e: "select", index: number): void;
  (e: "start"): void;
}>();

const list = ref<HTMLElement | null>(null);
const reducedMotion =
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const current = computed(() => props.cards[props.selected] ?? null);

/** Its best as a whole percentage, or null before there is one. */
const pct = (c: StepCard) => (c.best === null ? null : Math.round(c.best * 100));

/** The card on screen is centred in the list, as far as the list's ends allow. */
function centre(smooth: boolean): void {
  const el = list.value;
  const card = el?.querySelector<HTMLElement>(`[data-card="${props.selected}"]`);
  if (!el || !card) return;
  const top = card.offsetTop - (el.clientHeight - card.offsetHeight) / 2;
  el.scrollTo({ top: Math.max(0, top), behavior: smooth && !reducedMotion ? "smooth" : "auto" });
}

watch(
  () => props.selected,
  () => nextTick(() => centre(true)),
);
onMounted(() => centre(false));
</script>

<template>
  <aside class="steps" aria-label="Steps of the song">
    <div class="head">
      <span class="ttl">{{ label }}</span>
      <span class="lbl">PASSED</span>
      <span class="count num">{{ passed }} / {{ total }}</span>
    </div>

    <div class="body">
      <div
        ref="list"
        class="list"
        role="listbox"
        tabindex="0"
        :aria-label="label"
        :aria-activedescendant="`step-card-${selected}`"
      >
        <div
          v-for="(c, i) in cards"
          :id="`step-card-${i}`"
          :key="`${c.lessonId}#${c.hand}`"
          :data-card="i"
          class="card"
          :class="{ sel: i === selected, next: c.suggested, passed: c.state === 'passed', gap: c.gap }"
          role="option"
          :aria-selected="i === selected"
          @click="emit('select', i)"
        >
          <div class="crow">
            <span class="ctitle">{{ c.title }}</span>
            <span class="cbest num">
              <template v-if="pct(c) !== null">{{ pct(c) }}<small>%</small></template>
              <span v-else class="none">—</span>
            </span>
          </div>
          <div v-if="c.hint" class="cdesc">{{ c.hint }}</div>
          <div class="lbl">{{ c.facts }}</div>
          <div class="brow">
            <span class="best">
              <i v-if="pct(c) !== null" :style="{ width: `${pct(c)}%` }" />
              <b :style="{ left: `calc(${PASS_PERCENT}% - 1px)` }" />
            </span>
            <span v-if="justPassed === i" class="lbl status mark">JUST PASSED</span>
            <span v-else class="lbl status" :class="{ mark: c.status.tone === 'mark' }">{{ c.status.text }}</span>
          </div>
        </div>
      </div>
      <i class="fade top" aria-hidden="true" />
      <i class="fade bottom" aria-hidden="true" />
    </div>

    <div class="foot">
      <button v-if="current" class="start" @click="emit('start')">
        <i class="tri" aria-hidden="true" />
        <span class="what">START {{ current.title.toUpperCase() }}</span>
        <span class="k">SPACE</span>
      </button>
      <div class="keys">
        <span class="lbl">↑ ↓ CHOOSE A STEP</span>
        <span class="lbl">{{ back }}</span>
      </div>
    </div>
  </aside>
</template>

<style scoped>
/* Full height under the bar, the bar's own surface, a hairline down its left. */
.steps {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--bar);
  box-shadow: inset 1px 0 0 var(--bar-line);
  font-family: var(--sans);
  color: var(--txt);
}
.ttl {
  font-family: var(--mono);
  font-size: 8.5px;
  font-weight: 500;
  letter-spacing: 1.1px;
  color: var(--txt3);
}
.lbl {
  font-family: var(--mono);
  font-size: 7.5px;
  font-weight: 500;
  letter-spacing: 0.9px;
  color: var(--txt3);
  white-space: nowrap;
}
.head { flex: none; display: flex; align-items: baseline; gap: 8px; padding: 15px 18px 11px 16px; }
.head .lbl { margin-left: auto; }
.count { font-family: var(--mono); font-size: 13px; color: var(--txt); }

.body { position: relative; flex: 1; min-height: 0; }
.list {
  position: absolute;
  inset: 0;
  overflow-y: auto;
  scrollbar-width: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 6px 18px 46px 16px;
}
.list::-webkit-scrollbar { display: none; }
/* The list scrolls under a fade at either end, as the design draws it. */
.fade { position: absolute; left: 0; right: 0; height: 46px; pointer-events: none; }
.fade.top { top: 0; background-image: linear-gradient(to bottom, var(--bar), transparent); }
.fade.bottom { bottom: 0; background-image: linear-gradient(to top, var(--bar), transparent); }

.card {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 11px 12px 12px;
  border-radius: var(--r-field);
  opacity: 0.5;
  cursor: pointer;
}
.card:hover { opacity: 0.75; }
.card.sel { opacity: 1; background: var(--bed); box-shadow: inset 0 0 0 1px var(--hair); }
/* The suggestion keeps the amber ring it wears everywhere else. */
.card.next { box-shadow: inset 0 0 0 1.5px var(--led1); }
/* A new part, when parts have hands: its three cards read as a group. */
.card.gap { margin-top: 10px; }
/* Focused from the keyboard, the ring goes on the card the arrows move, as
   the global focus rule draws it, rather than round the whole list. */
.list:focus-visible { outline: none; }
.list:focus-visible .card.sel { outline: 1px solid var(--head); outline-offset: 1px; }

.crow { display: flex; align-items: baseline; gap: 8px; }
.ctitle { min-width: 0; font-size: 13px; font-weight: 600; letter-spacing: -0.1px; line-height: 1.3; color: var(--txt); }
.card.sel .ctitle { font-size: 15px; letter-spacing: -0.2px; }
.cbest { margin-left: auto; flex: none; font-family: var(--mono); font-size: 14px; line-height: 1; color: var(--txt); white-space: nowrap; }
.cbest small { font-size: 8px; color: var(--txt3); }
.cbest .none { color: var(--txt3); }
.cdesc { font-size: 11.5px; line-height: 1.45; color: var(--txt2); }

.brow { display: flex; align-items: center; gap: 10px; }
.best { position: relative; flex: 1; height: 4px; border-radius: 1px; background: var(--bed); box-shadow: inset 0 0 0 1px var(--hair); }
.card.sel .best { background: var(--bar); }
.best i { position: absolute; left: 0; top: 0; bottom: 0; border-radius: 1px; background: var(--chart-line); }
.card.passed .best i { background: var(--mark); }
/* The pass mark: the amber tick the picker's best bar carried. */
.best b { position: absolute; top: -3px; width: 2px; height: 10px; background: var(--led1); }
.status { width: 66px; flex: none; text-align: right; }
.status.mark { color: var(--led1); }

.foot { flex: none; display: flex; flex-direction: column; gap: 9px; padding: 12px 18px 14px 16px; }
.start {
  height: 30px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 12px;
  border: none;
  border-radius: var(--r-field);
  background: var(--start);
  color: var(--start-txt);
  font-family: var(--mono);
  font-size: 8.5px;
  font-weight: 500;
  letter-spacing: 1.1px;
  white-space: nowrap;
  cursor: pointer;
}
.start .what { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.start .k { margin-left: auto; flex: none; opacity: 0.72; }
.tri {
  width: 0;
  height: 0;
  flex: none;
  border-left: 6px solid currentColor;
  border-top: 4px solid transparent;
  border-bottom: 4px solid transparent;
}
.keys { display: flex; gap: 12px; justify-content: center; }
</style>
