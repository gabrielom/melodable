<script setup lang="ts">
/**
 * End of run. A lesson is a finite piece, so it earns a result screen rather
 * than a toast that disappears before you have read it.
 *
 * The run-history chart answers whether you are getting better, which takes
 * more than one run. Handoff 09 put it in place of a ranked list of your worst
 * lanes; the user missed the list, so both are here now. Handoff 14 (11i)
 * drew them as one figure: the lanes are bars on the chart's own 0–100 axis,
 * to its right, with this run's score carried across them as a dashed line —
 * so they cost the chart no width and none of its type shrinks.
 *
 * **Two layouts.** A plain lesson's run ends on the sheet over the lane, as
 * it always has. A step of a song ends in a **column** beside the song's
 * steps (turn 14, 14d, as the user changed it on 23 Dec 2026): the same
 * width as the steps column and glued to its left, the summary set top to
 * bottom, the history and the lanes as two figures one above the other. The
 * steps column beside it is the song's progress, so the column has no
 * stepper; its NEXT opens the next step written out, not its run.
 */
import { computed, ref } from "vue";
import { PALETTE, hueOf } from "@/engine/theme";
import { PADS } from "@/engine/gm";
import { noteName } from "@/engine/pitch";
import type { WeakLane } from "@/engine/scoring";
import { useSettings } from "@/stores/settings";
import type { HoldResult, InstrumentType, Rating } from "@/engine/types";
import {
  COLUMN,
  COLUMN_LANES,
  LANES,
  PLOT_END,
  VIEW,
  laneBars,
  type LaneGeometry,
} from "@/components/run-history";
import type { StepReport } from "@/engine/course";
import { HAND_NAME, HAND_TITLE, stepName, type StepHand } from "@/engine/hands";
import RunFigure, { type LaneBarView } from "@/components/RunFigure.vue";
import { useSheetFit } from "@/composables/useSheetFit";
import { useFocusOnOpen, useFocusTrap } from "@/composables/useFocusTrap";

const props = defineProps<{
  lessonName: string;
  instrument: InstrumentType;
  bpm: number;
  bars: number;
  repeats: number;
  noteCount: number;
  /** 0..1 over the whole run. */
  accuracy: number;
  bestCombo: number;
  /** Best accuracy for this lesson before this run, if there was one. */
  previousBest: number | null;
  tally: Readonly<Record<Rating, number>>;
  /**
   * Sustain over the run. Kept out of `tally` because a hold is a *second*
   * judgement on a note the tally has already counted — adding them together
   * would make the run look twice as long as it was.
   */
  holds: Readonly<Record<HoldResult, number>>;
  /** Strikes that hit nothing. Not in `tally` — none of them was a lesson note. */
  wrong: number;
  /** Every attempt at this lesson, oldest first, this run last. */
  attempts: readonly number[];
  /**
   * The lanes that need work most, weakest first — empty on a clean run. Each
   * carries its place in the lane order, so it wears the colour it has on the
   * lane stack and reads as that lane without needing to be read.
   */
  lanes: readonly (WeakLane & { hue: number })[];
  /** Piano: what the key for each pitch is called, as the keyboard labels it. */
  pitchNames: ReadonlyMap<number, string>;
  /**
   * Where the run left its song, when the lesson is a step of one. Present,
   * the song's progress is shown under the run-history chart — which a section
   * keeps, being a lesson with a history of its own.
   */
  step?: StepReport | null;
  /** The run cleared a plain lesson: leaving the summary moves on to the next. */
  cleared?: boolean;
  /** The lesson's own tempo — the one a step has to be passed at. */
  baseBpm: number;
  /** Over the lane, or the column beside a song's steps. */
  layout?: "sheet" | "column";
}>();

const emit = defineEmits<{
  (e: "again"): void;
  /** Leave the results: for the lessons from the sheet, back to the step from the column. */
  (e: "close"): void;
  /** Open another step of the song — any of them; none is locked. */
  (e: "step", lessonId: string, hand: StepHand): void;
}>();

const column = computed(() => props.layout === "column");

const settings = useSettings();
const palette = computed(() => PALETTE[settings.theme]);

const sheet = ref<HTMLElement | null>(null);
useSheetFit(sheet, "RunSummary");

/**
 * Focus goes to the run-again button as the summary opens, and back where it
 * was as it closes; Tab stays inside until then (handoff 16g, the user's yes
 * of 23 Dec 2026). Run again even where NEXT is the main button — their
 * answer to the frame's third question: Space plays the section again, as it
 * did when nothing here had focus, and a focused button takes Space for
 * itself (`spaceIsTransport`), so Space and the button are one action.
 */
const root = ref<HTMLElement | null>(null);
const again = ref<HTMLButtonElement | null>(null);
useFocusTrap(root);
useFocusOnOpen(() => again.value);

const score = computed(() => Math.round(props.accuracy * 100));
const isNewBest = computed(
  () => props.previousBest === null || props.accuracy > props.previousBest,
);

const meta = computed(() => {
  const parts = [
    props.instrument === "piano" ? "PIANO" : "PADS",
    `${props.bpm} BPM`,
    `${props.bars * props.repeats} BARS`,
    `${props.noteCount * props.repeats} NOTES`,
  ];
  return parts.join(" · ");
});

const ORDER: Rating[] = ["perfect", "great", "early", "late", "miss"];
/** The legend's words — sentence case, as 11i sets them. */
const LEGEND: Record<Rating, string> = {
  perfect: "Perfect",
  great: "Great",
  early: "Early",
  late: "Late",
  miss: "Missed",
};
/** Which way a weak lane leant, in the chart's own capitals. */
const LEAN: Partial<Record<Rating, string>> = { early: "EARLY", late: "LATE" };

const graded = computed(() => ORDER.reduce((n, r) => n + (props.tally[r] ?? 0), 0));
/** Segments of the one stacked bar, skipping bands nothing landed in. */
const bands = computed(() =>
  ORDER.map((r) => ({
    rating: r,
    label: LEGEND[r],
    count: props.tally[r] ?? 0,
    pct: graded.value ? ((props.tally[r] ?? 0) / graded.value) * 100 : 0,
    colour: palette.value.rating[r],
  })).filter((b) => b.count > 0),
);

/**
 * Sustain, as a share of the notes that had one to hold. A lesson with no
 * written durations has nothing to say here, so the figure stays off the
 * screen rather than reading a confident 100% about notes nobody held.
 */
const heldTotal = computed(() => props.holds.held + props.holds.short + props.holds.dropped);
const heldPct = computed(() =>
  heldTotal.value ? Math.round((props.holds.held / heldTotal.value) * 100) : null,
);

/**
 * The plot stops short of the weakest lanes when there are any and takes the
 * whole figure when there are none; only its end moves.
 */
const hasLanes = computed(() => props.lanes.length > 0);

// ------------------------------------------------------------------- song

const song = computed(() => props.step ?? null);

/**
 * A one-hand step is named for its hand everywhere the part is named — the
 * user confirmed handoff 15's suggestion: `PART C · LEFT HAND · RUN COMPLETE`.
 * A part with no hands to learn apart is only ever played with both, and
 * keeps its plain name.
 */
const title = computed(() => {
  const s = song.value;
  return s ? `${stepName(s.label, s.hand, s.handed && s.hand !== "BOTH")} · RUN COMPLETE` : "RUN COMPLETE";
});
const heading = computed(() => {
  const s = song.value;
  if (!s) return props.lessonName;
  // The lesson line is in sentence case: "Part B", "Full song" — or the
  // step's own name as its song file wrote it, "Cm left hand".
  const part = `${s.courseName} · ${s.title}`;
  return s.handed && s.hand !== "BOTH" ? `${part} · ${HAND_TITLE[s.hand]}` : part;
});

/**
 * The flag in the header. Inside a song, completing a section is the news, so
 * it outranks a new best — and says so in the amber the song's suggestion
 * wears, not in a rating's green. Clearing a plain lesson is the same kind of
 * news, and takes the same place and ink.
 */
const flag = computed<{ text: string; done: boolean } | null>(() => {
  const s = song.value;
  if (s?.partJustPassed) return { text: s.complete ? "SONG COMPLETE" : `${s.label} COMPLETE`, done: true };
  // A hand passed is news too, but not a part complete: it says which.
  if (s?.justPassed) return { text: `${HAND_NAME[s.hand]} PASSED`, done: true };
  if (props.cleared) return { text: "LESSON CLEARED", done: true };
  return isNewBest.value ? { text: "NEW BEST", done: false } : null;
});

/** This step, once the run is in. */
const thisPassed = computed(() => song.value?.passed ?? false);

/**
 * "RUN PART C AGAIN", or for one hand "RUN LEFT HAND AGAIN" — the header names
 * the part. A step with a name of its own is not named again here: "CM RIGHT
 * HAND WITHOUT OCTAVES" is already in the header twice, and beside a NEXT that
 * names the following one the row would not fit the sheet.
 */
const againLabel = computed(() => {
  const s = song.value;
  if (!s) return "RUN AGAIN";
  if (s.handed && s.hand !== "BOTH") return `RUN ${HAND_NAME[s.hand]} AGAIN`;
  return s.named ? "RUN AGAIN" : `RUN ${s.label} AGAIN`;
});

/**
 * Where NEXT goes: the next step, the user's answer to handoff 15's question —
 * right hand, left hand, both, then the next part. Within the part it names
 * the hand alone; into the next part it names that part and its step.
 */
const nextLabel = computed(() => {
  const s = song.value;
  const f = s?.following;
  if (!s || !f) return null;
  if (f.index === s.index) return `NEXT · ${HAND_NAME[f.hand]}`;
  return `NEXT · ${stepName(f.step.label, f.hand, f.step.hands.length > 1 && f.hand !== "BOTH")}`;
});
function goNext() {
  const f = song.value?.following;
  if (f) emit("step", f.step.lessonId, f.hand);
}

/** Where ✕ goes: the lessons from the sheet; from the column, the step written out beside it. */
const closeLabel = computed(() => (column.value ? "✕ BACK TO THE STEP" : "✕ LESSONS"));

/**
 * The run slower than the lesson counts for nothing towards completing it,
 * however well it went — saying so is the difference between "try again" and
 * "try again faster".
 */
const slowNote = computed(() =>
  song.value && !song.value.qualified && !thisPassed.value
    ? `PASSES COUNT AT ${props.baseBpm} BPM`
    : null,
);

// ------------------------------------------------------------ weakest lanes

/**
 * Weakest lanes, on the history's axis. Back after handoff 09 took them out:
 * the user missed them. The chart says whether you are getting better; this
 * says where to look next time — and the dashed line says which lanes fell
 * short of the run as a whole.
 */
const laneName = (lane: number) =>
  props.instrument === "piano"
    ? (props.pitchNames.get(lane) ?? noteName(lane))
    : (PADS[lane]?.name ?? `PAD ${lane + 1}`).toUpperCase();
/** The lane's own dimmed hue — the swatch it wears on the lane stack and the strip. */
const laneColour = (hue: number) => hueOf(palette.value, props.instrument, hue).dim;
/**
 * A name's size under its bar. 9px, as drawn, unless it would run into the
 * next one: a note name never does, but `CLOSED HAT` is half again the 40
 * pitch at that size, so a long pad name is set smaller rather than colliding.
 * Names keep 4 units apart — closer, `CLOSED HAT OPEN HAT` read as one
 * phrase — and handoff 15's frame is piano, so this case is ours.
 */
const MONO_ADVANCE = 0.6;
const nameSize = (name: string, geo: LaneGeometry) =>
  Math.min(9, (geo.pitch - 4) / (MONO_ADVANCE * name.length));

function barsFor(geo: LaneGeometry): LaneBarView[] {
  return laneBars(props.lanes, geo).map((b, i) => {
    const l = props.lanes[i];
    const name = laneName(l.lane);
    return {
      ...b,
      key: l.lane,
      value: Math.round(l.accuracy * 100),
      colour: laneColour(l.hue),
      name,
      size: nameSize(name, geo),
      lean: l.drift ? LEAN[l.drift] ?? null : null,
      leanColour: l.drift ? palette.value.rating[l.drift] : undefined,
    };
  });
}
/** The lanes as the layout stands them: beside the history, or under it on a wider pitch. */
const laneFigure = computed(() => {
  if (!hasLanes.value) return null;
  const geo = column.value ? COLUMN_LANES : LANES;
  return { geo, bars: barsFor(geo) };
});
const bars = computed(() => laneFigure.value?.bars ?? []);

/** The chart is a picture; a screen reader gets the same facts as a sentence. */
const historyLabel = computed(() => {
  const n = props.attempts.length;
  return n <= 1
    ? `First attempt at this lesson, ${score.value}%.`
    : `${n} attempts at this lesson, from ${Math.round(props.attempts[0] * 100)}% to ${score.value}%.`;
});
const lanesLabel = computed(() => {
  const weak = bars.value
    .map((b) => `${b.name} ${b.value}%${b.lean ? `, ${b.lean.toLowerCase()}` : ""}`)
    .join("; ");
  return `Weakest lanes: ${weak}.`;
});
const chartLabel = computed(() =>
  props.lanes.length ? `${historyLabel.value} ${lanesLabel.value}` : historyLabel.value,
);
</script>
<template>
  <!-- A plain lesson: the sheet over the lane. -->
  <div v-if="!column" ref="root" class="scrim" role="dialog" aria-modal="true" aria-label="Run complete">
    <div ref="sheet" class="sheet">
      <div class="head">
        <span class="ttl">{{ title }}</span>
        <span v-if="flag" class="flag" :class="{ done: flag.done }">{{ flag.text }}</span>
      </div>

      <div class="score-row">
        <span class="score"><b class="num">{{ score }}</b><i>%</i></span>
        <span class="about">
          <span class="lesson">{{ heading }}</span>
          <span class="meta">{{ meta }}</span>
        </span>
        <span class="stats">
          <span class="stat prev">
            <i class="k">PREV</i>
            <b class="num">{{ previousBest === null ? "—" : Math.round(previousBest * 100) }}</b>
          </span>
          <span class="stat combo"><i class="k">COMBO</i><b class="num">{{ bestCombo }}</b></span>
          <span v-if="heldPct !== null" class="stat">
            <i class="k">HELD</i><b class="num">{{ heldPct }}</b>
          </span>
          <!-- Only when there were some: a run with none should not be told
               it scored zero at something. -->
          <span v-if="wrong > 0" class="stat wrong">
            <i class="k">WRONG</i><b class="num">{{ wrong }}</b>
          </span>
        </span>
      </div>

      <!-- One bar across every band, so the shape of the run reads at a glance. -->
      <div class="bar8">
        <span
          v-for="b in bands"
          :key="b.rating"
          :style="{ width: `${b.pct}%`, background: b.colour }"
        />
      </div>
      <div class="legend">
        <span v-for="b in bands" :key="b.rating" class="leg">
          <i class="swatch" :style="{ background: b.colour }" />
          <span class="lword">{{ b.label }}</span>
          <b class="num">{{ b.count }}</b>
        </span>
      </div>

      <div class="rule" />

      <!-- One figure, one scale: the history, and beside it the weakest lanes
           on the same 0–100 axis. -->
      <div class="figure">
        <div class="fhead">
          <span class="fleft" :class="{ full: !hasLanes }">
            <span class="ttl">RUN HISTORY</span>
            <b class="hscore num">{{ score }}%</b>
          </span>
          <span v-if="hasLanes" class="fright">
            <span class="ttl">WEAKEST LANES</span>
            <span class="runkey"><i />THIS RUN</span>
          </span>
        </div>
        <RunFigure
          :width="VIEW.w"
          :plot-end="hasLanes ? PLOT_END.withLanes : PLOT_END.full"
          :lanes="laneFigure"
          :attempts="attempts"
          :accuracy="accuracy"
          :label="chartLabel"
        />
      </div>

      <!-- A plain lesson has nowhere to move on to: a step of a song ends in
           the column, never here. -->
      <div class="actions">
        <button ref="again" class="act primary" @click="emit('again')">
          <i class="tri" aria-hidden="true" />
          <span>{{ againLabel }}</span>
        </button>
        <button class="act ghost" @click="emit('close')">{{ closeLabel }}</button>
      </div>
    </div>
  </div>

  <!-- A step of a song: a column, glued to the steps column's left, the same
       width, everything one above the other. It scrolls when the window is
       too short for it; the buttons stay at its foot. -->
  <aside v-else class="results" aria-label="Run complete">
    <div class="rbody">
      <div class="head">
        <span class="ttl">{{ title }}</span>
        <span v-if="flag" class="flag" :class="{ done: flag.done }">{{ flag.text }}</span>
      </div>

      <div class="score-row">
        <span class="score"><b class="num">{{ score }}</b><i>%</i></span>
        <span class="stats">
          <span class="stat prev">
            <i class="k">PREV</i>
            <b class="num">{{ previousBest === null ? "—" : Math.round(previousBest * 100) }}</b>
          </span>
          <span class="stat combo"><i class="k">COMBO</i><b class="num">{{ bestCombo }}</b></span>
          <span v-if="heldPct !== null" class="stat">
            <i class="k">HELD</i><b class="num">{{ heldPct }}</b>
          </span>
          <span v-if="wrong > 0" class="stat wrong">
            <i class="k">WRONG</i><b class="num">{{ wrong }}</b>
          </span>
        </span>
      </div>
      <span class="about">
        <span class="lesson">{{ heading }}</span>
        <span class="meta">{{ meta }}</span>
      </span>

      <div class="bar8">
        <span
          v-for="b in bands"
          :key="b.rating"
          :style="{ width: `${b.pct}%`, background: b.colour }"
        />
      </div>
      <div class="legend">
        <span v-for="b in bands" :key="b.rating" class="leg">
          <i class="swatch" :style="{ background: b.colour }" />
          <span class="lword">{{ b.label }}</span>
          <b class="num">{{ b.count }}</b>
        </span>
      </div>

      <div class="rule" />

      <div class="figure">
        <div class="fhead">
          <span class="ttl">RUN HISTORY</span>
          <b class="hscore num">{{ score }}%</b>
        </div>
        <RunFigure
          :width="COLUMN.w"
          :plot-end="COLUMN.plotEnd"
          :lanes="null"
          :attempts="attempts"
          :accuracy="accuracy"
          :label="historyLabel"
        />
      </div>

      <!-- The lanes on their own axis, under the history: a lane under the
           dashed line fell short of this run as a whole. -->
      <div v-if="laneFigure" class="figure">
        <div class="fhead">
          <span class="ttl">WEAKEST LANES</span>
          <span class="runkey"><i />THIS RUN</span>
        </div>
        <RunFigure
          :width="COLUMN.w"
          :plot-end="null"
          :lanes="laneFigure"
          :attempts="attempts"
          :accuracy="accuracy"
          :label="lanesLabel"
        />
      </div>
    </div>

    <div class="ractions">
      <!-- Moving on is always on offer — nothing is locked. It is the main
           button once this step is passed, and under another go at it until
           then. Space runs it again from here, whichever button that is. -->
      <template v-if="song && nextLabel && thisPassed">
        <button class="act primary" @click="goNext">
          <i class="tri" aria-hidden="true" /><span class="what">{{ nextLabel }}</span>
        </button>
        <button ref="again" class="act plain" @click="emit('again')">
          <span class="what">{{ againLabel }}</span><span class="k">SPACE</span>
        </button>
      </template>
      <template v-else>
        <button ref="again" class="act primary" @click="emit('again')">
          <i class="tri" aria-hidden="true" /><span class="what">{{ againLabel }}</span>
          <span class="k">SPACE</span>
        </button>
        <button v-if="song && nextLabel" class="act plain" @click="goNext">
          <span class="what">{{ nextLabel }}</span>
        </button>
        <span v-if="slowNote" class="side-note">{{ slowNote }}</span>
      </template>
      <button class="act ghost" @click="emit('close')">{{ closeLabel }}</button>
    </div>
  </aside>
</template>

<style scoped>
/* The trainer stays on screen behind the scrim, the sheet centred on it. */
.scrim {
  position: absolute;
  inset: 0;
  z-index: 60;
  display: grid;
  place-items: center;
  background: var(--scrim);
}
/*
 * 620px of content, as 11i draws it: the figure below is exactly that wide,
 * so its type is set at the size written and never scaled. The design's
 * 620 is a content-box width; ours is border-box, hence the padding added.
 */
.sheet {
  width: 668px;
  max-width: calc(100% - 32px);
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 22px 24px;
  border-radius: var(--r-field);
  background: var(--gutter);
  box-shadow: 0 24px 60px #00000066, inset 0 0 0 1px var(--hair);
}

.ttl {
  font-family: var(--mono);
  font-size: 8.5px;
  font-weight: 500;
  letter-spacing: 1.1px;
  color: var(--txt3);
}

/* One slot, highest rank wins: a section complete or a lesson cleared, else
   NEW BEST. */
.head { display: flex; align-items: baseline; gap: 10px; }
.flag {
  margin-left: auto;
  font-family: var(--mono);
  font-size: 8.5px;
  font-weight: 500;
  letter-spacing: 1.1px;
  color: var(--flag-best);
}
/* Completing a section or clearing a lesson is news about where you are, not
   a rating of the run, so it wears the amber of the card you are on — never
   the green. */
.flag.done { color: var(--led1); }

.score-row { display: flex; align-items: flex-end; gap: 26px; }
.score { display: inline-flex; align-items: baseline; gap: 5px; }
.score b { font-size: 54px; line-height: 0.9; font-weight: 500; color: var(--txt); }
.score i { font-family: var(--mono); font-size: 14px; font-style: normal; color: var(--txt3); }
.about { display: flex; flex-direction: column; gap: 3px; padding-bottom: 3px; min-width: 0; }
.lesson {
  font-size: 15px;
  font-weight: 600;
  color: var(--txt);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.meta {
  font-family: var(--mono);
  font-size: 8.5px;
  font-weight: 500;
  letter-spacing: 1.1px;
  color: var(--txt3);
  white-space: nowrap;
}
.stats { margin-left: auto; display: flex; gap: 18px; flex: none; }
.stat { display: flex; flex-direction: column; align-items: flex-end; gap: 3px; }
.stat .k {
  font-family: var(--mono);
  font-size: 8.5px;
  font-weight: 500;
  font-style: normal;
  letter-spacing: 1.1px;
  color: var(--txt3);
}
.stat b { font-size: 17px; font-weight: 400; color: var(--txt); }
.stat.prev b { color: var(--txt2); }
/* The bar's CMB readout is the early amber; the summary's combo matches it. */
.stat.combo b { color: var(--rate-early); }
/* The one stat that is a count of mistakes, so it wears the rating that names
   them. */
.stat.wrong b { color: var(--rate-miss); }

.bar8 { display: flex; height: 8px; border-radius: 1px; overflow: hidden; background: var(--track); }
.bar8 span { display: block; }
.legend { display: flex; flex-wrap: wrap; gap: 16px; }
.leg { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; }
.swatch { width: 7px; height: 7px; border-radius: 2px; }
.lword { color: var(--txt2); }
.leg b { font-family: var(--mono); font-weight: 400; color: var(--txt); }

.rule { height: 1px; background: var(--hair); }

/* ------------------------------------------------------------- the figure */
.figure { display: flex; flex-direction: column; gap: 6px; }
/* The two headers stand over their halves of the figure, so their widths are
   the figure's own: the plot ends at 372 of 620 and the lanes start at 402. */
.fhead { display: flex; align-items: flex-end; height: 15px; }
.fleft { width: calc(100% * 372 / 620); flex: none; display: flex; align-items: flex-end; }
.fleft.full { width: 100%; }
.hscore { margin-left: auto; font-size: 15px; line-height: 1; font-weight: 400; color: var(--txt); }
.fright {
  margin-left: calc(100% * 30 / 620);
  flex: 1;
  display: flex;
  align-items: flex-end;
  gap: 8px;
}
.runkey {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-family: var(--mono);
  font-size: 7.5px;
  font-weight: 500;
  letter-spacing: 0.9px;
  color: var(--txt3);
}
.runkey i { width: 12px; border-top: 1.2px dashed var(--rate-perfect); }

.actions { display: flex; align-items: center; gap: 8px; margin-top: 1px; }
.act {
  height: 26px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 12px;
  border: none;
  border-radius: var(--r-field);
  font-family: var(--mono);
  font-size: 8.5px;
  font-weight: 500;
  letter-spacing: 1.1px;
  cursor: pointer;
}
.act.primary { background: var(--start); color: var(--start-txt); }
.act.plain { background: none; color: var(--txt); box-shadow: inset 0 0 0 1px var(--hair); }
.act.plain:hover { background: var(--hover); }
.side-note {
  font-family: var(--mono);
  font-size: 7.5px;
  letter-spacing: 1.2px;
  color: var(--txt3);
}
.act.ghost { margin-left: auto; background: none; color: var(--txt2); }
.act.ghost:hover { background: var(--hover); color: var(--txt); }
.tri {
  width: 0;
  height: 0;
  flex: none;
  border-left: 6px solid currentColor;
  border-top: 4px solid transparent;
  border-bottom: 4px solid transparent;
}

/* ------------------------------------------------------ the results column */
/* Beside a song's steps: the steps column's own surface and width, glued to
   its left with the same hairline, everything one above the other. */
.results {
  --figure-surface: var(--bar);
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--bar);
  box-shadow: inset 1px 0 0 var(--bar-line);
  color: var(--txt);
}
.rbody {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: thin;
  display: flex;
  flex-direction: column;
  gap: 14px;
  /* 300 pixels of content, which the figures are drawn at, one for one. The
     foot of it fades where the buttons hold still, as the steps column's list
     does, which says there is more below on a short window; the padding is
     the fade's, so nothing is left under it once scrolled to the end. */
  padding: 15px 20px 28px;
  -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 28px), transparent);
  mask-image: linear-gradient(to bottom, #000 calc(100% - 28px), transparent);
}
/* A column that scrolls must not shrink what is in it. The tally bar and the
   hairline have no content to hold them open, so on a window too short for
   the results they were the two things a flexbox squeezed, to nothing: at
   the default 1280x780 the bar was missing after any run with weak lanes. */
.rbody > * { flex: none; }
/* A named step's flag is nearly as long as its title ("CM RIGHT HAND WITHOUT
   OCTAVES COMPLETE"), and the two do not fit one line of 300px: the flag
   takes the line under the title, where it used to hold its width and leave
   the title 60px to wrap in, a word a line. A short pair ("PART C · RUN
   COMPLETE", "NEW BEST") still shares one line. */
.results .head { align-items: flex-start; flex-wrap: wrap; gap: 2px 10px; }
.results .head .ttl { min-width: 0; line-height: 1.5; }
.results .flag { flex: none; line-height: 1.5; }
.results .score-row { align-items: flex-end; gap: 14px; }
.results .stats { gap: 14px; }
.results .about { padding: 0; }
/* A step's name is long ("El Día de Mi Suerte practice · Cm right hand
   without octaves") and the column is narrow: it wraps rather than being cut. */
.results .lesson { white-space: normal; line-height: 1.3; }
.results .meta { white-space: normal; line-height: 1.5; }
.results .legend { gap: 6px 14px; }
.results .fhead { justify-content: space-between; }
.results .fhead .runkey { margin-left: 0; }

.ractions {
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  padding: 12px 20px 14px;
}
.ractions .act { height: 30px; white-space: nowrap; }
.ractions .act .what { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.ractions .act .k { margin-left: auto; flex: none; opacity: 0.72; }
.ractions .act.ghost { margin-left: 0; justify-content: center; }
.ractions .side-note { text-align: center; }
</style>
