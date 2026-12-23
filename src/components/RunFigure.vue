<script setup lang="ts">
/**
 * The summary's figure: the run history, and the weakest lanes on its own
 * 0–100 axis (handoff 14, 11i). The summary sheet draws both in one figure,
 * side by side; the results column beside a song's steps draws them as two,
 * one above the other (turn 14) — one component, so the two cannot come to
 * draw a run differently. Drawn 1:1: a unit of the figure is a pixel, so its
 * type is set at the size written and never shrinks.
 */
import { computed, ref } from "vue";
import {
  AXIS_DOT_R,
  AXIS_Y,
  BADGE,
  CURRENT_DOT_R,
  DOT_R,
  FOOT_Y,
  HIT_BAND,
  TIP,
  VIEW,
  badgeAt,
  chipRight,
  historyChart,
  hitStrips,
  tipAt,
  yOf,
  type LaneBar,
  type LaneGeometry,
} from "@/components/run-history";

/** A lane's bar, with what is written over and under it. */
export interface LaneBarView extends LaneBar {
  key: number;
  value: number;
  colour: string;
  name: string;
  /** The name's size: smaller for a long pad name than for a note's. */
  size: number;
  lean: string | null;
  leanColour?: string;
}

const props = defineProps<{
  /** The figure's width, in its own units — which are pixels. */
  width: number;
  /** Draw the run history, its plot ending here; null leaves it out. */
  plotEnd: number | null;
  /** Draw the weakest lanes, standing where `geo` puts them; null leaves them out. */
  lanes: { geo: LaneGeometry; bars: readonly LaneBarView[] } | null;
  /** Every attempt, oldest first, this run last. */
  attempts: readonly number[];
  /** This run, 0..1: the dashed line across the lanes. */
  accuracy: number;
  /** The figure for a screen reader, as a sentence. */
  label: string;
}>();

const chart = computed(() => historyChart(props.attempts, props.plotEnd ?? props.width - 6));
/** How far a hover chip may reach — never into the lanes' column. */
const right = computed(() =>
  chipRight(props.width, props.plotEnd !== null ? (props.lanes?.geo ?? null) : null),
);

/**
 * The footer, inside the figure: `FIRST` under the left-hand end, the count
 * centred under the plot, `THIS RUN` at the plot's end — or under the lone dot
 * of a first attempt, which sits at the left where a history begins.
 */
const countX = computed(() => (26 + chart.value.x1) / 2);
const nowLabel = computed(() =>
  props.attempts.length > 1
    ? { x: chart.value.x1, anchor: "end" }
    : { x: 26, anchor: "start" },
);

/**
 * Which run the pointer is over, if any.
 *
 * The chart is a shape to read at a glance; the score behind each dot is
 * there for when you want it, not stamped over every dot. The pointer answers
 * to a strip per run rather than a circle round each dot — circles overlapped
 * once there were enough runs, and named the neighbour of the one pointed at.
 */
const hovered = ref<number | null>(null);
const hoveredPoint = computed(() =>
  hovered.value === null ? null : (chart.value.points[hovered.value] ?? null),
);
const strips = computed(() => hitStrips(chart.value.points, chart.value.x1));
/** Where the score chip sits, in the chart's own coordinates. */
const tipBox = computed(() =>
  hoveredPoint.value ? tipAt(hoveredPoint.value, right.value) : null,
);

/**
 * The BEST badge, always drawn on the best run wherever it sits — once there
 * is more than one run to be best among. A first attempt is trivially its own
 * best, and the header already says so.
 */
const bestBadge = computed(() => {
  const c = chart.value;
  if (c.points.length < 2 || c.bestIndex === null) return null;
  return badgeAt(c.points[c.bestIndex], right.value);
});

/** This run's score, carried from its dot across the lanes — or across them alone. */
const runY = computed(() => yOf(props.accuracy));
const runFrom = computed(() =>
  props.plotEnd !== null ? (chart.value.current?.x ?? chart.value.x1) : (props.lanes?.geo.x0 ?? 0),
);
</script>

<template>
  <svg
    class="chart"
    :viewBox="`0 0 ${width} ${VIEW.h}`"
    role="img"
    :aria-label="label"
  >
    <!-- Two rules only, across both halves. This is a shape to read. -->
    <line v-for="g in chart.gridlines" :key="g.value" class="grid" x1="26" :x2="width - 6" :y1="g.y" :y2="g.y" />
    <text class="tick" x="0" :y="chart.gridlines[0].y + 3.5">100</text>
    <text class="tick" x="6" :y="chart.gridlines[1].y + 3.5">50</text>

    <template v-if="lanes">
      <line v-if="lanes.geo.divider !== null" class="divider" :x1="lanes.geo.divider" :x2="lanes.geo.divider" y1="14" y2="164" />
      <line class="zero" :x1="lanes.geo.x0" :x2="lanes.geo.x1" :y1="yOf(0)" :y2="yOf(0)" />
      <!-- Bars, then the line, then the words (handoff 15 §03). The line
           has to cross every bar — that is how a lane that beat the run
           shows — and the values go over it, outlined, so one sitting
           right on the line still reads. -->
      <rect
        v-for="b in lanes.bars"
        :key="`bar-${b.key}`"
        :x="b.x"
        :y="b.y"
        :width="lanes.geo.barW"
        :height="b.h"
        rx="1"
        :fill="b.colour"
      />
      <line class="runline" :x1="runFrom" :x2="lanes.geo.x1" :y1="runY" :y2="runY" />
      <g v-for="b in lanes.bars" :key="`words-${b.key}`">
        <text class="lval" :x="b.cx" :y="b.y - 5">{{ b.value }}</text>
        <text class="lname" :x="b.cx" :y="lanes.geo.nameY" :font-size="b.size">{{ b.name }}</text>
        <!-- Which way it leant: a result, so the rating's own colour. -->
        <text class="llean" :x="b.cx" :y="lanes.geo.leanY" :style="{ fill: b.leanColour }">{{ b.lean ?? "—" }}</text>
      </g>
    </template>

    <template v-if="plotEnd !== null">
      <!-- Each label sits where the thing it describes sits. -->
      <text v-if="chart.first" class="foot" x="26" :y="FOOT_Y">
        FIRST {{ Math.round(chart.first.value * 100) }}%
      </text>
      <text class="foot mid" :x="countX" :y="FOOT_Y">
        {{ attempts.length }} {{ attempts.length === 1 ? "ATTEMPT" : "ATTEMPTS" }}
      </text>
      <text class="foot now" :x="nowLabel.x" :y="FOOT_Y" :text-anchor="nowLabel.anchor">THIS RUN</text>

      <polyline v-if="chart.path" class="line" :points="chart.path" />
      <circle
        v-for="(pt, i) in chart.points"
        :key="i"
        class="dot"
        :cx="pt.x"
        :cy="pt.y"
        :r="DOT_R"
      />
      <circle
        v-if="chart.current"
        class="now"
        :cx="chart.current.x"
        :cy="chart.current.y"
        :r="CURRENT_DOT_R"
      />

      <!-- A rule with a dot at each end, not a boxed baseline. -->
      <line class="axis" x1="26" :x2="chart.x1" :y1="AXIS_Y" :y2="AXIS_Y" />
      <circle class="axis-cap" cx="26" :cy="AXIS_Y" :r="AXIS_DOT_R" />
      <circle class="axis-cap" :cx="chart.x1" :cy="AXIS_Y" :r="AXIS_DOT_R" />

      <!-- BEST, always, on the best run: up and to the left of its dot,
           where the cursor never is (handoff 14's own place and size). -->
      <g v-if="bestBadge" class="best">
        <rect class="badge" :x="bestBadge.x" :y="bestBadge.y" :width="BADGE.w" :height="BADGE.h" rx="2" />
        <text class="badge-t" :x="bestBadge.x + BADGE.w / 2" :y="bestBadge.y + 10">BEST</text>
      </g>

      <!-- The score, in the flag's box but not its colour: green is a
           rating here (`--rate-perfect`), and a 62% run wearing it would
           be saying "perfect" about a poor one. -->
      <g v-if="tipBox && hoveredPoint">
        <rect
          class="tipbox"
          :x="tipBox.x"
          :y="tipBox.y"
          :width="TIP.w"
          :height="TIP.h"
          rx="2"
        />
        <text class="tip-t" :x="tipBox.x + TIP.w / 2" :y="tipBox.y + TIP.h / 2 + 3.6">
          {{ Math.round(hoveredPoint.value * 100) }}%
        </text>
      </g>

      <!-- Invisible targets: a strip per run, touching and never
           overlapping, so the run named is always the nearest one. -->
      <rect
        v-for="(h, i) in strips"
        :key="`hit${i}`"
        class="hit"
        :x="h.x"
        :y="HIT_BAND.y"
        :width="h.w"
        :height="HIT_BAND.h"
        @mouseenter="hovered = i"
        @mouseleave="hovered = null"
      />
    </template>
  </svg>
</template>

<style scoped>
.chart { display: block; width: 100%; height: auto; overflow: visible; }
.chart text { font-family: var(--mono); }
.grid { stroke: var(--chart-grid); stroke-width: 1; }
.tick { font-size: 8px; fill: var(--txt3); }
.divider { stroke: var(--hair); stroke-width: 1; }
.zero { stroke: var(--todo); stroke-width: 1; }
/* Drawn over the dashed line, outlined in the surface the figure sits on (the
   sheet's, unless its parent says otherwise) so a value sitting just under
   the run's score breaks the line around it rather than being struck through
   (handoff 15 §03). */
.lval {
  font-size: 9.5px;
  fill: var(--txt);
  text-anchor: middle;
  stroke: var(--figure-surface, var(--gutter));
  stroke-width: 3;
  stroke-linejoin: round;
  paint-order: stroke;
}
.lname { font-weight: 500; fill: var(--txt); text-anchor: middle; }
.llean { font-size: 7px; font-weight: 500; letter-spacing: 0.8px; fill: var(--txt3); text-anchor: middle; }
/* This run's score, across the lanes: a lane under the line fell short of
   the run as a whole. The run's own green, as its dot. */
.runline { stroke: var(--rate-perfect); stroke-width: 1.2; stroke-dasharray: 3 3; }
.foot { font-size: 7.5px; font-weight: 500; letter-spacing: 0.9px; fill: var(--txt3); }
.foot.mid { text-anchor: middle; }
/* One step brighter: of the three, this is the one the eye should land on. */
.foot.now { fill: var(--txt2); }

.axis { stroke: var(--todo); stroke-width: 1.4; stroke-linecap: round; }
.axis-cap { fill: var(--todo); }
/* Neutral on purpose: the line is the trend, not a judgement, so it never
   takes a timing colour. */
.line {
  fill: none;
  stroke: var(--chart-line);
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.dot { fill: var(--chart-line); }
/* This run: the accuracy colour, a size larger — the one point the eye should
   find without looking for it. */
.now { fill: var(--rate-perfect); }

/* Wider than the dot it covers — a 3px circle is not a pointer target. */
.hit { fill: transparent; cursor: default; }
.badge { fill: var(--rate-perfect); pointer-events: none; }
.badge-t {
  font-size: 8px;
  font-weight: 500;
  letter-spacing: 1px;
  fill: var(--start-txt);
  text-anchor: middle;
  pointer-events: none;
}
/* The score behind a dot, on demand — the BEST flag's box and type, but never
   its fill: `--rate-perfect` is a *rating*, and a 62% run wearing it would be
   reading as a judgement of that run. */
.tipbox { fill: var(--bar); stroke: var(--hair); stroke-width: 1; pointer-events: none; }
.tip-t {
  font-size: 10px;
  letter-spacing: 1.2px;
  fill: var(--txt);
  text-anchor: middle;
  pointer-events: none;
}
</style>
