/**
 * The training session: owns the transport, scorer, and lesson advancement,
 * and drives the falling-note canvas from a single requestAnimationFrame loop.
 *
 * All timing reads `audio.now` (the AudioContext clock). Hardware hits are
 * converted from midir timestamps onto that clock via HostClock before
 * grading — never graded at "whenever the Vue handler ran".
 */

import { computed, onMounted, onUnmounted, ref, shallowRef, watch, type Ref } from "vue";
import { useSettings } from "@/stores/settings";
import { useLessons } from "@/stores/lessons";
import { useHistory } from "@/stores/history";
import { useChords } from "@/stores/chords";
import { useCourses } from "@/stores/courses";
import { qualifies, stepKey, stepReport, type StepReport } from "@/engine/course";
import { handsOf, staffPlan, stepHandsFor, type StaffPlan, type StepHand } from "@/engine/hands";
import { lessonKey } from "@/engine/lesson-edit";
import type { HoldResult, LinkState, MidiMessage, Rating } from "@/engine/types";
import { shownTempo } from "@/engine/types";
import {
  Transport,
  phaseDelta,
  START_DELAY,
  type StartGrid,
  type TransportPosition,
} from "@/engine/transport";
import { PALETTE } from "@/engine/theme";
import {
  Scorer,
  inRun,
  lessonTargets,
  lessonRepeats,
  visibleLoopSpan,
  previewInstances,
  weakestLanes,
  type NoteInstance,
  type TargetNote,
  type WeakLane,
} from "@/engine/scoring";
import { clearsLesson } from "@/engine/advance";
import { HostClock } from "@/engine/host-clock";
import { noteToPad, PADS } from "@/engine/gm";
import type { AudioEngine } from "@/engine/audio";
import type { LaneRenderer, LearnFrame, PageFrame } from "@/views/lane-frame";
import { PadLanes } from "@/views/pads/PadLanes";
import { PianoRoll } from "@/views/piano/PianoRoll";
import { SheetStaff } from "@/views/sheet/SheetStaff";
import { PageView } from "@/views/sheet/PageView";
import { LearnSheet } from "@/views/sheet/LearnSheet";
import { NoteByNote, onsetsOf, soundingAt } from "@/engine/learn";
import { useNotationFont } from "@/composables/useNotationFont";
import { noteNameIn } from "@/engine/notation";
import { wasPlayed } from "@/engine/quantize";
import { buildScore } from "@/engine/score";
import { commonSpellings, spellNotes } from "@/engine/spelling";
import { chordsForLoop, diatonicTriad, hasHarmony } from "@/engine/harmony";
import {
  barsOnLane,
  clampRegion,
  lessonBarOf,
  regionAt,
  regionBeats,
  regionTargets,
  runBeatOf,
  type LoopRegion,
  type RegionSource,
} from "@/engine/loop-region";
import type { WrongMark } from "@/views/lane-geometry";
import { Overview, type LoopGrab } from "@/views/Overview";
import { normalizeRange } from "@/engine/pitch";

export interface RatingPop {
  id: number;
  lane: number;
  rating: Rating;
}

/**
 * How long a loop region is when the button is first pressed.
 *
 * Eight bars — long enough to be a passage rather than a lick, short enough to
 * go round often. Only a starting length; the strip is where it is set.
 */
const LOOP_BARS = 8;
const FLASH_MS = 520;

/**
 * Something the transport can play round: the lesson's own pattern, or a loop
 * region standing in for one.
 */
interface Pattern {
  targets: readonly TargetNote[];
  bars: number;
  /** How many times it plays: the lesson's repeats, or `Infinity` for a region. */
  passes: number;
  /** The region it is, or null for the lesson's own pattern. */
  region: LoopRegion | null;
  /** For a region: each target's own note in the run (`regionTargets`). */
  sources: readonly RegionSource[] | null;
}

/** How far ahead (seconds) clicks and guide notes are scheduled. */
const LOOKAHEAD = 1.0;

/**
 * How long after LISTEN is pressed its first note sounds: enough for the
 * first window of notes to be queued on the audio clock ahead of it.
 */
const LISTEN_LEAD = 0.12;

/**
 * Phase error we tolerate before re-anchoring to Link. Below this the drift is
 * inaudible, and correcting it every poll (~30 Hz) would jitter the playhead
 * for nothing.
 */
const LINK_DEADBAND = 0.003;

/**
 * How long a Link snapshot is worth starting against. They arrive at ~30 Hz, so
 * anything this old means the session has gone — Link switched off, or the last
 * peer left — and pressing Start should not pin beat 0 to a dead grid.
 */
const LINK_GRID_TTL = 0.5;

export function useTrainer(
  audio: AudioEngine,
  canvasEl: Ref<HTMLCanvasElement | null>,
  overviewEl?: Ref<HTMLCanvasElement | null>,
  /**
   * A song's steps screen is up (turn 14): parked, the lane shows the step
   * written out to learn rather than the run's opening bars, and the strip
   * above it has nothing to show. A run started from it is an ordinary run.
   */
  learnOn: Ref<boolean> = ref(false),
) {
  const settings = useSettings();
  const lessons = useLessons();
  const history = useHistory();
  const courses = useCourses();
  const chords_ = useChords();
  /** The active lesson comes from the library store — one source of truth. */
  const lesson = computed(() => lessons.current);

  const playing = ref(false);
  const bpm = ref(lesson.value.bpm);
  /** Link tempos are fractional; the bar shows one decimal, as designed. */
  const bpmLabel = computed(() => shownTempo(bpm.value));
  /**
   * Whether the guide part sounds — its fader being up, and nothing else.
   *
   * This was a toggle in the bar beside a `CLICK` one, and both were gates on
   * scheduling audio and nothing more: neither touched the scorer, the frame
   * or the run. A fader at zero says the same thing, so the pair went and the
   * mixer took the job. Still gates the *scheduling* rather than letting notes
   * play into a silent bus — same result, no work done for nothing.
   */
  const guide = computed(() => settings.volGuide > 0);

  /** The finished run's numbers, frozen for the summary screen. */
  const runResult = ref<{
    accuracy: number;
    bestCombo: number;
    previousBest: number | null;
    tally: Readonly<Record<Rating, number>>;
    /** Sustain, counted separately — a second judgement on the same notes. */
    holds: Readonly<Record<HoldResult, number>>;
    /**
     * Strikes that hit nothing. Kept out of `tally` for the same reason holds
     * are: the tally answers how the lesson's notes went, and none of these
     * was one of them. It does count against `accuracy`.
     */
    wrong: number;
    /**
     * Every attempt at this lesson, oldest first, this run included — what
     * the summary's history chart draws.
     */
    attempts: readonly number[];
    /**
     * The tempo the run was played at, as the bar read it when it ended. The
     * summary names this and not the bar's tempo now: the results column
     * leaves the bar live beside it, and a nudge of the readout (or Link)
     * used to rewrite the tempo of a run already played.
     */
    bpm: number;
    /** Where this run left its song, when the lesson is a step of one. */
    step: StepReport | null;
    /**
     * The run cleared its lesson (`clearsLesson`), so the summary says so and
     * leaving it moves the library on (`leave`). Never a step of a song: a
     * step is passed, and the song's own order is the way on from it.
     */
    cleared: boolean;
    /**
     * The lanes that need work most, over the whole run, each with its place
     * in `hueOrder` so the summary paints it the colour it wears on the lane.
     */
    lanes: (WeakLane & { hue: number })[];
  } | null>(null);
  /**
   * True once a run has played to the end, until the next one starts or the
   * lesson is parked. The bar keeps the final ACC/CMB on screen for as long.
   * It is the result being there and nothing else, so the two cannot disagree.
   */
  const runComplete = computed(() => runResult.value !== null);
  const accuracy = ref(100);
  const combo = ref(0);
  const bestCombo = ref(0);
  const toast = ref<string | null>(null);
  const pops = ref<RatingPop[]>([]);
  /**
   * Strikes that hit nothing, for the lane to dot where they landed.
   *
   * A plain array rather than a ref: it is read once a frame by the render
   * loop and never by a template, so making it reactive would re-run Vue for
   * something canvas is already drawing (invariant 6).
   */
  const wrongMarks: WrongMark[] = [];
  /** Handed to the lane when there is no run, so no frame allocates one. */
  const NO_MARKS: readonly WrongMark[] = [];
  const NO_RATINGS: ReadonlyMap<string, Rating> = new Map();

  /**
   * A clock a connection, forgotten when the device changes. midir promises
   * its timestamps count from one moment only for as long as a connection
   * lives: Core MIDI's happen to be the machine's own clock, the same for
   * every port, while Windows and ALSA start again each time a port is
   * opened. One clock was kept for the whole sitting, and it trusts the
   * smallest gap it has seen in its last 64 messages — so on those systems,
   * after a device was unplugged and reopened by itself, every strike was
   * placed where the old connection's count would have put it, minutes in
   * the past, until 64 messages had gone by (shown with the stamps faked:
   * a run played on the beat scored nothing). The DAW port is a connection
   * of its own, opened a moment after the main one, so it keeps its own.
   */
  const midiClocks = new Map<MidiMessage["port"], HostClock>();
  function forgetMidiClocks(): void {
    midiClocks.clear();
  }

  const isPiano = computed(() => lesson.value.instrument === "piano");

  /** The active palette, handed to the canvas renderers each frame. */
  const palette = computed(() => PALETTE[settings.theme]);

  /**
   * Pitch → lane, the one thing that differs between the two views. For pads
   * a lane is a pad index; for piano it's the pitch itself (invariant 4 — the
   * scorer never knows which instrument it's grading).
   */
  function laneOf(pitch: number): number | null {
    return isPiano.value ? pitch : noteToPad(pitch);
  }

  /**
   * Which hand this run is graded on: one, during a song part's one-hand step
   * (handoff 15), and both otherwise. Chosen with the lesson in the library
   * store; a hand the lesson has no notes for falls back to both, so a stale
   * choice can never leave a run with nothing to play. A lesson played one way
   * only — an exercise for one hand, from a song file — is played that way
   * whatever was asked.
   */
  const hand = computed<StepHand>(() => {
    const steps = stepHandsFor(lesson.value);
    if (steps.length === 1) return steps[0];
    const h = lessons.hand;
    return h !== "BOTH" && steps.includes(h) ? h : "BOTH";
  });

  /**
   * The hand each note is played with, index for index with `lesson.notes` —
   * piano only. It is also the staff a note is written on: a clip that kept
   * its hands apart is engraved the way its own score is, the left hand on the
   * bass staff wherever it reaches, and a one-hand step plays exactly one
   * staff's notes.
   */
  const noteHands = computed(() => (isPiano.value ? handsOf(lesson.value.notes) : undefined));
  /** The music has notes in both hands at all — what the learn view's caption says of it. */
  const twoHands = computed(() => {
    const h = noteHands.value;
    return !!h && h.includes("L") && h.includes("R");
  });

  /**
   * The notes of the other hand, index for index with `lesson.notes`, during
   * a one-hand step — undefined otherwise. They stay in `targets` so the lane,
   * the staff, the key and the hues are exactly the both-hands ones; they are
   * only marked, and the scorer, the renderers and the playback each read the
   * mark.
   */
  const accompany = computed(() => {
    const hands = noteHands.value;
    if (hand.value === "BOTH" || !hands) return undefined;
    return hands.map((h) => h !== hand.value);
  });

  const targets = computed(() =>
    lessonTargets(lesson.value, laneOf, accompany.value, noteHands.value),
  );
  /** The notes this run grades — every note, unless one hand is being learned. */
  const gradedCount = computed(() => targets.value.filter((t) => !t.accompaniment).length);

  /**
   * The lanes this lesson uses, in order: pad indices left to right, or the
   * distinct pitches of a piano lesson. One list, which the lane colours are
   * indexed by as well.
   */
  const lanes = computed(() => [...new Set(targets.value.map((t) => t.lane))].sort((a, b) => a - b));
  /** Piano: the distinct pitches this lesson asks for — the keys to mark. */
  const lessonPitches = computed(() => (isPiano.value ? lanes.value : []));

  /**
   * Piano: the visible key range — deliberately between the two extremes.
   *
   * Showing only the lesson's own keys gives no sense of where the hand sits;
   * showing all 88 makes a five-note lesson a speck. So: the lesson's pitches
   * plus a few semitones of air, widened symmetrically to two octaves. Two is
   * enough context to place the notes on the instrument, and unlike the three
   * this used to force, it does not leave most of the roll empty — which is
   * also what made the rows thin and the keys wide.
   */
  const MIN_PIANO_SPAN = 24; // semitones = 2 octaves
  const PITCH_PAD = 3; // semitones of air either side of the lesson's own notes
  const LOWEST_KEY = 21; // A0
  const HIGHEST_KEY = 108; // C8
  /** C3 to C6: what to frame when there is no note to frame. */
  const EMPTY_RANGE = [48, 84] as const;

  const pianoRange = computed<[number, number]>(() => {
    const pitches = lanes.value;
    let lo = pitches.length ? pitches[0] - PITCH_PAD : EMPTY_RANGE[0];
    let hi = pitches.length ? pitches[pitches.length - 1] + PITCH_PAD : EMPTY_RANGE[1];

    const shortfall = MIN_PIANO_SPAN - (hi - lo);
    if (shortfall > 0) {
      lo -= Math.floor(shortfall / 2);
      hi += Math.ceil(shortfall / 2);
    }

    // Slide (don't shrink) the window back inside the playable range.
    if (lo < LOWEST_KEY) {
      hi += LOWEST_KEY - lo;
      lo = LOWEST_KEY;
    }
    if (hi > HIGHEST_KEY) {
      lo -= hi - HIGHEST_KEY;
      hi = HIGHEST_KEY;
    }

    return normalizeRange(Math.max(LOWEST_KEY, lo), Math.min(HIGHEST_KEY, hi));
  });

  /**
   * Run shape. A lesson is a finite piece of music: the pattern plays
   * `totalLoops` times and then ends.
   */
  const loopBeats = computed(() => lesson.value.bars * lesson.value.beatsPerBar);

  /**
   * Ableton Link's quantum: one bar, the unit Ableton itself uses.
   *
   * It was the lesson's whole loop, which sounds tighter and is worse. Phase
   * against an 8-beat quantum only ever names every other bar of the session,
   * and *which* every-other is fixed by a session timeline neither app chose —
   * so a two-bar lesson sat on the wrong half of a four-bar set at even odds,
   * with nothing the player could do about it. A one-bar quantum names every
   * bar, which is what lets the press time choose.
   */
  const linkQuantum = computed(() => lesson.value.beatsPerBar);

  /** One treble staff: what a lesson with no hands to speak of is written on. */
  const ONE_STAFF: StaffPlan = { clefs: ["treble"], strayLine: 60 };

  /**
   * The staves the sheet writes this lesson on (`staffPlan`). Off
   * `lesson.notes`, so it is the lesson's own answer and a loop region cannot
   * move a note from one staff to the other half way through a sitting.
   */
  const staves = computed(() =>
    isPiano.value ? staffPlan(lesson.value.notes, noteHands.value) : ONE_STAFF,
  );

  /**
   * The key the lesson is in when nothing is overridden — what `AUTO` on the
   * bar's `KEY` chip stands for: the one set in edit mode if there is one,
   * otherwise read off its own pitches — an imported clip carries no key, and
   * asking the player to name one before they can read the staff would be a
   * worse trade than getting it right from the notes. Pads have no pitch, so
   * there is nothing to derive.
   */
  const autoKey = computed(() => (isPiano.value ? lessonKey(lesson.value) : 0));
  /**
   * The key everything reads from: the staff's signature, the degree labels
   * and the chord ribbon. Hand-set when the player has said otherwise —
   * degrees are meaningless without a key, and a clip that uses only part of
   * a scale honestly derives a smaller one (handoff 11 §1.5).
   */
  const keyFifths = computed(() =>
    isPiano.value && settings.keyOverride !== null ? settings.keyOverride : autoKey.value,
  );
  /**
   * Piano: how each of the lesson's notes is written — E♭ or D♯ — read off
   * the music around it (`spellNotes`), index for index with `targets`. The
   * staff asks the same question of the same notes (`buildScore`), so every
   * name on the screen is the one drawn on the staff.
   */
  const lessonSpelt = computed(() =>
    isPiano.value ? spellNotes(targets.value, keyFifths.value, lesson.value.beatsPerBar) : [],
  );
  /**
   * Piano: what the key for each pitch the lesson uses is called — on the
   * keyboard, and under a lane in the summary. One name a key, so a black key
   * takes the way the lesson writes that note most (`commonSpellings`).
   *
   * Empty for pads, whose lanes are not pitches and are not spelt. Without
   * that it asked for the writing of notes nobody had written, and threw —
   * inside the render that puts the summary up, which every screen shares:
   * the end of every pads run lost that render and whatever else was in it.
   */
  const pitchNames = computed(() => {
    const names = new Map<number, string>();
    if (!isPiano.value) return names;
    for (const [pitch, written] of commonSpellings(targets.value, lessonSpelt.value)) {
      names.set(pitch, noteNameIn(pitch, keyFifths.value, written));
    }
    return names;
  });
  /**
   * The harmony read off the lesson's notes, a chord for each bar on the lane
   * (handoff 11 §1.5), before anything named by hand is laid over it — what
   * `AUTO` in a bar's menu stands for.
   *
   * Only when degrees are on: the ribbon is the harmonic half of that reading
   * and means nothing beside letter names. Empty for pads.
   */
  const derivedChords = computed(() => {
    if (!isPiano.value || settings.noteLabel !== "degree") return [];
    // The lesson's own notes, not `targets`: the harmony is weighted by how
    // long a note is, and `lessonTargets` zeroes any length under the hold
    // floor. Reading it from there would make every melody a wash of equal
    // notes, which is exactly what the weighting exists to avoid.
    const notes = lesson.value.notes.map((n) => ({
      lane: n.pitch,
      beat: n.time,
      duration: n.duration ?? 0,
      written: n.duration ?? 0,
    }));
    // Looping, the ribbon describes the *region*, because that is the pattern
    // under the playhead. Reading the lesson's chords against a region that
    // starts anywhere but a pattern boundary would put every block a bar or
    // two out — the ribbon's own blocks are indexed from the playing pattern's
    // beat 0, not the lesson's.
    const { region: r, bars } = onLane.value;
    return chordsForLoop(
      r
        ? regionTargets(notes, loopBeats.value, totalLoops.value, r, lesson.value.beatsPerBar)
            .targets
        : notes,
      lesson.value.beatsPerBar,
      bars,
      keyFifths.value,
    );
  });

  /**
   * The harmony the ribbon shows: the derived chords, with every bar named
   * by hand replacing its own. Empty when the lesson yields no chords at all,
   * which is the renderers' signal to draw no strip rather than a row of
   * empty blocks.
   *
   * A bar named by hand replaces the derived one outright. Derivation from a
   * melody has a floor it cannot get under — two chords can be the same
   * pitch classes — and when it is wrong the player is the only one who
   * knows. The extras go: `V(add6)` is a reading of the notes, and once the
   * chord itself is disputed that reading is not evidence for anything.
   */
  const chords = computed(() => {
    // `chordOverrides` is already keyed by the bar on the lane, like the
    // derived chords.
    const overrides = chordOverrides.value;
    const named = derivedChords.value.map((c, bar) => {
      const degree = overrides[bar];
      if (degree === undefined) return c;
      return diatonicTriad(degree, keyFifths.value);
    });
    return hasHarmony(named) ? named : [];
  });

  /** Bars this lesson has had named by hand, keyed by the lesson's own bar. */
  const lessonOverrides = computed(() => chords_.forLesson(lesson.value.id));

  /**
   * The same, re-keyed to the bars the ribbon is actually drawing, so a named
   * bar wears its dot — and its chord — wherever the region happens to start.
   */
  const chordOverrides = computed(() => {
    const { region: r, bars } = onLane.value;
    return barsOnLane(lessonOverrides.value, r, bars, lesson.value.bars);
  });
  const totalLoops = computed(() => lessonRepeats(lesson.value));
  /** The run in bars — what the strip spans and what a region is placed in. */
  const runBars = computed(() => lesson.value.bars * totalLoops.value);

  /**
   * Looping a stretch of the run, to drill it.
   *
   * **Practice, not a run.** The region repeats until you stop: there is no
   * end, so no summary, nothing written to history and no clearing a lesson by
   * looping its easy eight bars. Accuracy and combo still move so you can see
   * how the pass went; they simply never get totted up into a result.
   *
   * Not persisted, and it needs no default position: pressing the button plants
   * the region at the playhead, so where it goes is decided fresh every time.
   */
  const loopOn = ref(false);
  const loopRegion = ref<LoopRegion>({ fromBar: 0, bars: LOOP_BARS });

  /** The region in force, kept inside the run, or null with loop mode off. */
  const region = computed(() =>
    loopOn.value ? clampRegion(loopRegion.value, runBars.value) : null,
  );

  /**
   * The region flattened into a pattern of its own, and the map back to the
   * run's own notes — which is what puts a rating on the right dot of a strip
   * that is still drawing the whole run.
   */
  const regionPattern = computed(() => {
    const r = region.value;
    return r
      ? regionTargets(
          targets.value,
          loopBeats.value,
          totalLoops.value,
          r,
          lesson.value.beatsPerBar,
        )
      : null;
  });

  /**
   * What the next Start will play: the lesson's pattern, or the region
   * standing in for one — which never ends, and that one value is the whole of
   * "practice, not a run" (see `play`).
   */
  const selected = computed<Pattern>(() => {
    const r = region.value;
    const flat = regionPattern.value;
    return r && flat
      ? { targets: flat.targets, bars: r.bars, passes: Infinity, region: r, sources: flat.sources }
      : {
          targets: targets.value,
          bars: lesson.value.bars,
          passes: totalLoops.value,
          region: null,
          sources: null,
        };
  });

  /**
   * The pattern of the run that is going, or held — null while the lane is
   * parked.
   *
   * Kept apart from `selected` because the two part company: the region on the
   * strip can be dragged, or loop mode switched, while a run is still going
   * round the old one or held on its last frame. Until a restart brings them
   * back together, everything that describes the run — the score, the ribbon,
   * what is played back, where a rating lands on the strip — has to be read
   * off the pattern the scorer was actually given. Reading the selection
   * instead played the *new* region's guide notes over the old one for as long
   * as a drag lasted, and re-wrote a held frame's figures from a pattern that
   * was not the one frozen on it.
   */
  const running = shallowRef<Pattern | null>(null);

  /**
   * The pattern on the lane: the run's own while one is going or held, and
   * otherwise the one the next Start will play, which is what the parked lane
   * previews. Everything that describes *the music under the playhead* reads
   * this. Everything that describes *the whole run* keeps reading the
   * lesson's own, because the strip still draws all of it.
   */
  const onLane = computed(() => running.value ?? selected.value);

  /** A transport for the lesson's own pattern, or for the one a run is given. */
  function makeTransport(bars = lesson.value.bars, passes = totalLoops.value): Transport {
    return new Transport({ bpm: bpm.value, beatsPerBar: lesson.value.beatsPerBar, bars, totalLoops: passes });
  }
  let transport = makeTransport();
  let scorer = new Scorer(targets.value);

  let renderer: LaneRenderer | null = null;
  let overview: Overview | null = null;
  /**
   * Rating per note instance for the whole run, keyed by the scorer's
   * `loop:target` id. The overview strip shows the entire run, so grades have
   * to survive past the repeat that earned them.
   */
  const runRatings = new Map<string, Rating>();
  let raf = 0;
  let lastLoop = -1;
  let nextRepeat = 0;
  let popId = 0;
  const timers = new Set<number>();
  const reducedMotion =
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const timeOf = (loopIndex: number, beat: number) => transport.timeOf(loopIndex, beat);

  /**
   * Spawn every repeat of a finite run up to `last`, once and in order. The
   * frame loop asks as far as the lane can see and a strike as far as its own
   * repeat; whichever asks first, a repeat is spawned once.
   */
  function spawnThrough(last: number): void {
    const end = Math.min(last, transport.totalLoops - 1);
    while (nextRepeat <= end) scorer.spawnLoop(nextRepeat++, timeOf);
  }

  /**
   * The repeats worth having instances for right now, from the window the
   * renderer last drew. With no renderer (audio-only) it falls back to the
   * current repeat and the next, which is what this used to do unconditionally.
   */
  function loopSpan(absBeat: number) {
    const view = renderer?.visibleBeats();
    // A bar further ahead than the lane can see. A note is wider than its
    // beat — the left half of its head, its accidental, its ledger lines —
    // so a repeat spawned only as its first beat reaches the edge has that
    // much of its first note appear at once instead of scrolling in.
    const ahead = view ? view.ahead + transport.beatsPerBar : 0;
    return visibleLoopSpan(absBeat, transport.loopBeats, view?.behind ?? 0, ahead);
  }

  /**
   * Sheet mode is available, which is not the same as switched on.
   *
   * Piano only: handoff 10 draws a treble staff read by pitch and a keyboard
   * under it, and neither says anything about a drum pad. Six of the seven
   * built-ins are pads, so for most of the library the ROLL/SHEET pair is
   * simply not there — a percussion staff was never drawn and inventing one
   * is not the same as building this handoff.
   */
  const sheetAvailable = computed(() => isPiano.value);
  /** Canvas cannot wait for a webfont, so the staff holds until it is here. */
  const { ready: notationReady } = useNotationFont();
  /** The view actually in force, once availability is taken into account. */
  const sheetOn = computed(() => sheetAvailable.value && settings.laneMode === "sheet");
  /**
   * The page view (turn 12): the same notation as the sheet, laid out as
   * printed pages instead of scrolling. A third way to read the same run, and
   * piano only for the sheet's reasons.
   */
  const pageOn = computed(() => sheetAvailable.value && settings.laneMode === "page");
  /** Either of the two that draw notation, which share the colour toggle and the score. */
  const notationOn = computed(() => sheetOn.value || pageOn.value);

  /** The lesson was played rather than written down, which its score is told. */
  const played = computed(() => wasPlayed(lesson.value));

  /**
   * The pattern on the lane, written out as a score — sheet only, and worked
   * out once for as long as the pattern, the key and the staves stand. The
   * renderer lays it over every pass and inks each head from the instance it
   * stands for (`NoteInstance.index`), which is why this is the score of the
   * pattern *on the lane* and of no other.
   */
  const score = computed(() => {
    // A page is the whole run, so it is written from the lesson's own pattern
    // whatever the lane is going round; a loop region is only tinted on it.
    const p = pageOn.value
      ? { targets: targets.value, bars: lesson.value.bars }
      : sheetOn.value
        ? onLane.value
        : null;
    if (!p) return null;
    return buildScore(p.targets, {
      beatsPerBar: lesson.value.beatsPerBar,
      loopBeats: p.bars * lesson.value.beatsPerBar,
      keyFifths: keyFifths.value,
      staves: staves.value,
      played: played.value,
    });
  });

  /**
   * The roll's half of the same thing: how each note of the pattern on the
   * lane is written, which is what its label names it by. A loop region is
   * spelled as the stretch it is, exactly as its score would be.
   */
  const spelt = computed(() => {
    if (!isPiano.value || notationOn.value) return null;
    const p = onLane.value;
    return p.targets === targets.value
      ? lessonSpelt.value
      : spellNotes(p.targets, keyFifths.value, lesson.value.beatsPerBar);
  });

  // ------------------------------------------------------------- learn view

  /**
   * The steps screen's left pane (turn 14, 14a and 14c): the step written out
   * once — on a staff in SHEET and PAGE, as a still roll page in ROLL — to be
   * read, listened to and played through note by note before a run. Nothing
   * in it reaches the scorer. Piano only: a pads step keeps the parked lane.
   */
  const learnView = computed(() => learnOn.value && isPiano.value);

  /**
   * What the DOM lays over the learn view's canvas — the captions along its
   * top, the tools along its bottom — in CSS pixels, so the music is set in
   * the room between. Written by the App as those overlays are laid out.
   */
  const learnInsets = { top: 0, bottom: 0 };

  /** The notes NOTE BY NOTE waits for, onset by onset, in order. */
  const onsets = computed(() => onsetsOf(targets.value));

  /** LISTEN: the step played once at the bar's tempo, both hands sounding. */
  const listening = ref(false);
  /** When its first beat sounds, its tempo, and how far ahead it has been queued, in beats. */
  let listen: { start: number; spb: number; queued: number } | null = null;
  /** The keys sounding under LISTEN's playhead, for the keyboard to light. */
  const listenKeys = ref<readonly number[]>([]);

  /** NOTE BY NOTE: no clock, nothing graded — each onset waited for in turn. */
  const noteByNote = ref(false);
  let walk: NoteByNote | null = null;
  /** The onset being waited for, counted from 0. */
  const walkIndex = ref(0);
  /** The keys it waits for, which the keyboard rings. */
  const cuedKeys = computed<readonly number[]>(() =>
    noteByNote.value ? (onsets.value[walkIndex.value]?.lanes ?? []) : [],
  );

  function setListening(on: boolean): void {
    if (on === listening.value) return;
    if (!on) return endListening(true);
    if (playing.value || !learnView.value) return;
    setNoteByNote(false);
    listen = { start: audio.now + LISTEN_LEAD, spb: 60 / bpm.value, queued: 0 };
    listening.value = true;
  }

  /**
   * LISTEN is over. Stopped by hand it is silenced, as a run's stop is; played
   * to its end it is not, so the last notes ring out.
   */
  function endListening(cut: boolean): void {
    if (!listening.value) return;
    listening.value = false;
    listen = null;
    listenKeys.value = [];
    if (cut) audio.cancelScheduled("guide", "notes");
  }

  function setNoteByNote(on: boolean): void {
    if (on === noteByNote.value) return;
    if (on) {
      if (playing.value || !learnView.value) return;
      endListening(true);
      walk = new NoteByNote(onsets.value);
    } else {
      walk = null;
    }
    walkIndex.value = 0;
    noteByNote.value = on;
  }

  /** A key struck with no run going: NOTE BY NOTE's to hear, when it is on. */
  function practise(lane: number): void {
    if (walk?.strike(lane)) walkIndex.value = walk.index;
  }

  /**
   * One frame of LISTEN: queue the notes coming up on the audio clock, light
   * the keys sounding now, and stop once the step has played through.
   */
  function tickListen(now: number): void {
    const l = listen;
    if (!l) return;
    const beats = loopBeats.value;
    const beat = (now - l.start) / l.spb;
    const to = Math.min(beats, beat + LOOKAHEAD / l.spb);
    if (to > l.queued) {
      // The window never opens behind the playhead, for the reason the
      // transport's does not (`advanceScheduler`): frames stop while the
      // window is covered, and a note queued in the past sounds at once —
      // every note of the gap in one burst on the first frame back.
      const from = Math.max(l.queued, beat);
      for (const t of targets.value) {
        if (t.beat >= from && t.beat < to) playLane(t.lane, l.start + t.beat * l.spb);
      }
      l.queued = to;
    }
    const keys = beat < 0 ? [] : soundingAt(targets.value, beat);
    const was = listenKeys.value;
    if (keys.length !== was.length || keys.some((k, i) => k !== was[i])) listenKeys.value = keys;
    if (beat >= beats) endListening(false);
  }

  /**
   * One time round the step, laid out from its first beat on a clock that
   * starts at 0 — which is what lets a renderer draw it with the frame's
   * clock and beat at 0 and nothing else changed.
   */
  let learnCache: { targets: readonly TargetNote[]; spb: number; list: NoteInstance[] } | null = null;
  function learnInstances(): readonly NoteInstance[] {
    const spb = transport.secPerBeat;
    const t = targets.value;
    if (!learnCache || learnCache.targets !== t || learnCache.spb !== spb) {
      const lb = loopBeats.value;
      learnCache = { targets: t, spb, list: previewInstances(t, lb, 1, spb, 0, lb) };
    }
    return learnCache.list;
  }

  /** The learn view's own half of the frame. */
  function learnFrame(now: number): LearnFrame {
    const waiting = noteByNote.value ? (onsets.value[walkIndex.value] ?? null) : null;
    const heard = listen ? Math.min(loopBeats.value, Math.max(0, (now - listen.start) / listen.spb)) : null;
    return {
      score: notationOn.value ? score.value : null,
      targets: targets.value,
      beats: loopBeats.value,
      repeats: totalLoops.value,
      playhead: waiting ? waiting.beat : heard,
      waiting: waiting ? waiting.notes : null,
      top: learnInsets.top,
      bottom: learnInsets.bottom,
      // The step is written as the run's pages will be: the page's own
      // spacing, in PAGE. The sheet is spaced by time until it can be printed.
      printed: pageOn.value && settings.pageSpacing === "printed",
    };
  }

  /** The wheel, over the learn view: a long step scrolls. */
  function scrollLearn(dx: number, dy: number): void {
    if (learnView.value) renderer?.scrollLearn?.(dx, dy);
  }

  /** Build the renderer matching the current lesson and view mode. */
  function buildRenderer(): void {
    const el = canvasEl.value;
    renderer = el
      ? learnView.value && notationOn.value && notationReady.value
        ? new LearnSheet(el)
        : sheetOn.value && notationReady.value
          ? new SheetStaff(el)
          : pageOn.value && notationReady.value
            ? new PageView(el)
            : isPiano.value
              ? new PianoRoll(el)
              : new PadLanes(el)
      : null;
    renderer?.resize();

    const oel = overviewEl?.value ?? null;
    overview = oel ? new Overview(oel) : null;
    overview?.resize();
  }

  /**
   * Where the playhead sits while stopped: the first beat of the count-in, not
   * the first beat of the run. During a count-in the transport's `absBeat`
   * climbs from `-countInBeats` to 0, so parking there means pressing Start
   * changes nothing about where the notes are drawn — they simply begin to
   * move. Anchoring at 0 instead put the opening note under the playhead and
   * then threw it a bar to the right the moment the count-in began.
   */
  const idleAbsBeat = () =>
    -transport.countInBeats - START_DELAY / transport.secPerBeat;

  /**
   * The frame a stopped run is held on, or null when the lane is parked.
   *
   * Stopping pauses the picture where it is; **Start** is what returns to the
   * top of the exercise, count-in and all. So there are three states here, not
   * two: running, held, and parked — and the middle one is a stopped transport
   * that must still draw a moving run's last frame.
   *
   * The clock is stored with the position because every note's place on screen
   * derives from `now`: an instance carries an absolute audio time, and the
   * renderers draw it at `(inst.time - f.now) / secPerBeat` beats from the
   * playhead. Draw a held frame against the live clock and it scrolls away
   * exactly as if nothing had been stopped — which is the same trap the
   * wrong-note dots fell into, `now` advancing whether the transport does or
   * not.
   */
  let held: { now: number; pos: TransportPosition } | null = null;

  /**
   * The parked preview's instances, rebuilt only when the pattern or the
   * lane's window actually changes. The list is stable and only the times are
   * rewritten each frame, so sitting on the lesson screen does not allocate a
   * fresh set of objects sixty times a second.
   */
  let previewCache: {
    targets: readonly TargetNote[];
    loopBeats: number;
    passes: number;
    reach: number;
    list: NoteInstance[];
  } | null = null;

  /**
   * The lane parked one count-in before the run: the pattern the next Start
   * will play, laid out from its first beat.
   *
   * `selected`, not the transport's pattern. The transport on hand is the last
   * run's, and with loop mode switched since — or a region moved — it is no
   * longer what Start will play: the lane used to preview the lesson's opening
   * bars while the strip above it pointed at the region.
   */
  function previewFrame(now: number): readonly NoteInstance[] {
    if (!renderer) return [];
    const p = selected.value;
    const lb = p.bars * transport.beatsPerBar;
    const ahead = renderer.visibleBeats().ahead || lb;
    // The count-in occupies the first stretch of the visible window, so only
    // the remainder of it can hold run content — and a bar past that, so that
    // whatever straddles the lane's edge has all of its notes: the sheet draws
    // a beam only when every note under it is there.
    const reach = Math.ceil(Math.max(0, ahead - transport.countInBeats) + transport.beatsPerBar);
    const c = previewCache;
    if (
      !c ||
      c.targets !== p.targets ||
      c.loopBeats !== lb ||
      c.passes !== p.passes ||
      c.reach !== reach
    ) {
      previewCache = {
        targets: p.targets,
        loopBeats: lb,
        passes: p.passes,
        reach,
        list: previewInstances(p.targets, lb, p.passes, transport.secPerBeat, 0, reach),
      };
    }
    // Re-anchored to the clock each frame; also picks up a tempo change,
    // since `secPerBeat` is read here rather than baked into the list.
    const spb = transport.secPerBeat;
    const offset = -idleAbsBeat();
    const list = previewCache!.list;
    for (const i of list) {
      i.time = now + (offset + i.loopIndex * lb + i.beat) * spb;
      i.endTime = i.time + i.duration * spb;
    }
    return list;
  }

  /**
   * The frame handed to whichever renderer is active this tick. With `learn`,
   * the steps screen's: one time round the step on a clock at 0, no run.
   */
  function drawFrame(
    now: number,
    pos: { countIn: boolean; countInBeat: number; absBeat: number } | null,
    learn: LearnFrame | null = null,
  ): void {
    if (!renderer) return;
    renderer.resize();
    renderer.draw({
      now: learn ? 0 : now,
      secPerBeat: transport.secPerBeat,
      absBeat: learn ? 0 : (pos?.absBeat ?? idleAbsBeat()),
      beatsPerBar: transport.beatsPerBar,
      lessonName: lesson.value.name,
      playing: pos !== null,
      countIn: pos?.countIn ?? false,
      countInBeat: pos?.countInBeat ?? 0,
      countInBeats: transport.countInBeats,
      // Parked, the lane previews the run at its first beat, so opening a
      // lesson shows what you are about to play rather than an empty field.
      // The scorer is not involved until the transport runs.
      instances: learn ? learnInstances() : pos ? scorer.instances : previewFrame(now),
      reducedMotion,
      palette: palette.value,
      theme: settings.theme,
      orientation: settings.laneOrientation,
      colourMode: notationOn.value ? settings.colourMode : "all",
      chordOverrides: chordOverrides.value,
      // A mark belongs to a run. Stopped, the lane is showing the lesson
      // parked at its first beat — there is nothing being played, so there is
      // nothing to have played wrongly. Gated on the same `pos` that decides
      // between live instances and the preview, so a stop path added later
      // cannot forget to do it: it is one question, asked once.
      wrongMarks: pos ? wrongMarks : NO_MARKS,
      keyFifths: keyFifths.value,
      spelt: spelt.value,
      // Degrees on a page are drawn (12f) and not yet agreed, so a page
      // names notes by letter whatever the bar's pair says — and so does a
      // step written out to learn, which is engraved as a page's lines are.
      labelMode: isPiano.value && !pageOn.value && !(learn && notationOn.value) ? settings.noteLabel : "note",
      // The ribbon is a map of time going by; a still page has none.
      chords: learn ? [] : chords.value,
      instrument: lesson.value.instrument,
      hueOrder: lanes.value,
      staves: staves.value,
      // Both of the pattern on the lane — the run's own while there is one,
      // which is the list `scorer.instances` was spawned from.
      score: score.value,
      passes: onLane.value.passes,
      padLanes: lanes.value,
      padLayout: settings.padLayout,
      lowNote: pianoRange.value[0],
      highNote: pianoRange.value[1],
      page: !learn && pageOn.value && score.value ? pageFrame(pos) : null,
      learn,
    });
  }

  /**
   * The page view's half of the frame: the whole run, where the playhead is
   * in it, and how its notes are to be inked.
   */
  function pageFrame(pos: { countIn: boolean; absBeat: number } | null): PageFrame {
    const lane = onLane.value;
    const bpb = lesson.value.beatsPerBar;
    const tint = region.value ? regionBeats(region.value, bpb) : null;
    const going = lane.region && lane.sources ? regionBeats(lane.region, bpb) : null;
    return {
      score: score.value!,
      targets: targets.value,
      passes: totalLoops.value,
      // Parked and in the count-in the playhead waits where the run starts.
      runBeat: pos && !pos.countIn ? runBeatFor(pos.absBeat) : runBeatFor(0),
      // A parked page previews what is to come, as the lane does: the last
      // run's colours stay on the strip and off the page.
      ratings: pos ? runRatings : NO_RATINGS,
      loop: going && lane.sources ? { from: going.from, to: going.to, sources: lane.sources } : null,
      tint: tint ? { from: tint.from, to: tint.to } : null,
      title: lesson.value.name,
      printed: settings.pageSpacing === "printed",
    };
  }

  /** The strip above the lane: the whole run, and where the playhead is. */
  function drawOverview(runBeat: number | null): void {
    if (!overview) return;
    overview.resize();
    overview.draw({
      targets: targets.value,
      instrument: lesson.value.instrument,
      padLanes: lanes.value,
      // The lesson's own run, never the transport's. Looping, the transport is
      // playing the region as its pattern and would describe a run eight bars
      // long that repeats for ever — and the strip's whole job here is to show
      // where in the *real* run that region sits.
      loopBeats: loopBeats.value,
      totalLoops: totalLoops.value,
      beatsPerBar: transport.beatsPerBar,
      runBeat,
      ratings: runRatings,
      // The renderer reports the window it just drew, so the overview's
      // viewport rectangle always matches what is actually on screen.
      view:
        runBeat === null
          ? null
          : (renderer?.overviewView?.() ?? renderer?.visibleBeats() ?? null),
      loop: region.value
        ? {
            from: regionBeats(region.value, lesson.value.beatsPerBar).from,
            to: regionBeats(region.value, lesson.value.beatsPerBar).to,
          }
        : null,
      palette: palette.value,
      theme: settings.theme,
    });
  }

  /**
   * The playhead's beat in the *run*, for the strip.
   *
   * Looping, the transport counts passes of the region from its own beat 0, so
   * it has to be put back where it belongs before the strip can mark it.
   */
  function runBeatFor(absBeat: number): number {
    // The region the lane is going round, which while a run is going or held
    // is the run's own and not whatever the strip has been dragged to since.
    const r = onLane.value.region;
    return r ? runBeatOf(absBeat, r, lesson.value.beatsPerBar) : absBeat;
  }

  // ----------------------------------------------------------------- control

  /** Start a run. The caller must have initialized audio (user gesture). */
  function play(): void {
    // A run is the step for real: LISTEN and NOTE BY NOTE are what comes
    // before one, and neither carries on into it.
    endListening(true);
    setNoteByNote(false);
    // Start always returns to the top of the exercise, whatever was held.
    park();
    const p = selected.value;
    running.value = p;
    scorer = new Scorer(p.targets);
    // A region's passes are endless, so its run never finishes: no summary,
    // nothing recorded, no lesson cleared by drilling its easy eight bars.
    // That one value is the whole of "practice, not a run" — `finishRun` is
    // reached from `pos.finished` and nowhere else.
    transport = makeTransport(p.bars, p.passes);
    const startedAt = audio.now;
    transport.start(startedAt, START_DELAY, startGrid(startedAt));
    playing.value = true;
  }

  /**
   * Take back the dots struck since `t`. The four-corner gesture's first three
   * notes are ordinary strikes when they land — only the fourth makes them a
   * command — and a held frame should not show them as mistakes.
   */
  function forgetMarksSince(t: number): void {
    let keep = 0;
    for (const m of wrongMarks) if (m.time < t) wrongMarks[keep++] = m;
    wrongMarks.length = keep;
  }

  function stop(): void {
    // Read the position *before* stopping: a stopped transport reports beat 0,
    // which is the one answer this must not get.
    //
    // Nothing is held out of a count-in. It runs *before* the exercise, so
    // there is no place on the timeline to pause at — and a frozen countdown
    // sits there mid-ring still reading ESC TO STOP, which is an instruction
    // for a run that is no longer going. Parking is the honest picture there,
    // and it is what the lane already showed a moment earlier.
    const at = audio.now;
    const pos = playing.value && transport.isPlaying ? transport.position(at) : null;
    held = pos && !pos.countIn ? { now: at, pos } : null;
    if (!held) running.value = null;
    transport.stop();
    playing.value = false;
    // The dots are **not** cleared here. They belong to the run, and the run
    // is being held rather than thrown away — so they stay for as long as the
    // frame they were struck in does. What keeps them off a parked lane is the
    // gate in `drawFrame`, which is the mechanism and always was; clearing at
    // each stop path is what shipped first and what missed this one.
    //
    // The click and the guide are queued ahead of the playhead; without this
    // they keep sounding for a beat or two after the transport has stopped.
    cancelPlayback();
  }

  /**
   * The bar of the run under a point on the mini strip, or null before it has
   * drawn. Off the strip's own recorded geometry, like every other hit test
   * here — a pointer arrives between frames and has to be answered against the
   * picture actually on screen.
   */
  function stripBarAtPoint(x: number): number | null {
    const beat = overview?.beatAt(x) ?? null;
    return beat === null ? null : Math.floor(beat / lesson.value.beatsPerBar);
  }

  /** What a point on the strip would take hold of, region-wise. */
  function stripGrabAt(x: number): LoopGrab {
    return region.value ? (overview?.grabAt(x) ?? null) : null;
  }

  /**
   * Where the playhead is in the run right now, wherever it is standing.
   *
   * Running, held or parked — the three states the lane can be in, answered as
   * one beat so the loop button does not have to care which.
   */
  function playheadRunBeat(): number {
    if (playing.value && transport.isPlaying) {
      const pos = transport.position(audio.now);
      return pos.countIn ? runBeatFor(0) : runBeatFor(pos.absBeat);
    }
    if (held) return runBeatFor(held.pos.absBeat);
    return onLane.value.region ? runBeatFor(0) : 0;
  }

  /**
   * Turn looping on or off. On, the region is planted where the playhead is.
   *
   * **Restarts the run** when it is playing, count-in and all, rather than
   * slipping into the loop on the next pass. The region is played as a pattern
   * of its own by an ordinary transport and scorer — which is what keeps the
   * timing engine out of this entirely — and swapping the pattern under a
   * running transport is exactly the surgery that buys. The count-in is also a
   * fair warning that the music is about to jump somewhere else.
   */
  function setLoop(on: boolean): void {
    if (on === loopOn.value) return;
    if (on) {
      loopRegion.value = regionAt(
        playheadRunBeat(),
        lesson.value.beatsPerBar,
        LOOP_BARS,
        runBars.value,
      );
    }
    loopOn.value = on;
    restartIfPlaying();
  }

  /** Move or resize the region. Same restart rule as the toggle. */
  function setLoopRegion(next: LoopRegion, commit: boolean): void {
    loopRegion.value = clampRegion(next, runBars.value);
    if (commit) restartIfPlaying();
  }

  /**
   * Re-enter the run under whatever the loop is now.
   *
   * Only while playing: stopped, the next Start picks the change up anyway,
   * and a region dragged about on a held lane should leave the held frame
   * alone until it is asked to move.
   */
  function restartIfPlaying(): void {
    if (!playing.value) return;
    stop();
    play();
  }

  /**
   * Drop a held frame and show the lesson parked and ready.
   *
   * Leaving the trainer ends the hold: coming back to a lesson should show
   * what you are about to play, not a half-played lane from the last sitting.
   * `play` and a lesson change do the same thing on their own way there.
   */
  function park(): void {
    held = null;
    running.value = null;
    // The summary is a finished run's last word, and it goes with the hold:
    // left standing, re-opening the lesson — or going back to a song's steps
    // from it — brought the old run's results back up. Opening the same
    // lesson again does not trigger the lesson watcher, so everything a run
    // leaves behind is cleared here: its ratings on the strip and its dots
    // with it.
    runResult.value = null;
    runRatings.clear();
    wrongMarks.length = 0;
    lastLoop = -1;
    nextRepeat = 0;
    accuracy.value = 100;
    combo.value = 0;
    bestCombo.value = 0;
    pops.value = [];
  }

  /**
   * Leave the trainer: a run still going is stopped, and what is held or
   * finished is put away.
   *
   * **Leaving the summary of a run that cleared its lesson is what moves the
   * library on**, to the next lesson on home. The run's end used to do it, and
   * the lesson changing under the summary put the finished run away before it
   * was ever drawn: the best runs were the ones with no result screen, only a
   * toast. RUN AGAIN is not leaving; it plays the same lesson, and what counts
   * then is how that run ends.
   */
  function leave(): void {
    if (playing.value) stop();
    const cleared = runResult.value?.cleared ?? false;
    park();
    if (!cleared) return;
    const inSong = courses.members();
    lessons.advance((l) => inSong.has(l.id));
  }

  /**
   * Return to an idle, ready state for the current lesson. Called when the
   * lesson changes, so the tempo, lanes, and HUD all reflect the new lesson
   * before the next Play.
   */
  function resetForLesson(): void {
    // Another step: LISTEN was playing the old one, and NOTE BY NOTE starts
    // the new one from its first note.
    endListening(true);
    if (walk) {
      walk = new NoteByNote(onsets.value);
      walkIndex.value = 0;
    }
    park();
    // A region is placed in *this* run's bars, so it means nothing in another
    // lesson's. Loop mode goes with it rather than pointing somewhere new.
    loopOn.value = false;
    transport.stop();
    playing.value = false;
    cancelPlayback();
    bpm.value = lesson.value.bpm;
    transport = makeTransport();
    scorer = new Scorer(targets.value);
  }

  /**
   * Give the transport a new tempo; true when the notes' times moved with it.
   *
   * Three states, three answers. **Running**, the playhead stays where it is
   * and every note still to come has to be retimed. **Parked**, the transport
   * is simply told: the parked lane is drawn from its tempo, and the lead-in
   * before the count-in is a fixed time, which is a different number of beats
   * at each tempo — left on the old one, the lane sat a few pixels off where
   * Start would put it and twitched there on the press. **Held**, it is
   * left alone: the frozen frame's notes carry the times they were playing
   * at, and a new tempo under them would stretch the picture. The next Start
   * builds its transport from `bpm` either way.
   */
  function retune(v: number, now: number): boolean {
    if (playing.value) {
      transport.setBpm(v, now);
      return true;
    }
    if (!held) transport.setBpm(v);
    return false;
  }

  /** Manual tempo change (the slider). Keeps the playhead continuous. */
  function setBpm(v: number): void {
    bpm.value = v;
    if (retune(v, audio.now)) scorer.retime(timeOf);
  }

  // ------------------------------------------------------------ Ableton Link

  /**
   * Link's clock is its own; map it onto the audio clock so a slow event
   * delivery can't skew the phase we align to. Separate from the MIDI mapper —
   * midir and Link aren't guaranteed to read the same underlying clock.
   */
  const linkClock = new HostClock();

  /**
   * The latest grid Link described, in audio-clock terms — what `play` pins
   * beat 0 to. Null until a snapshot arrives, and treated as gone once it is
   * older than `LINK_GRID_TTL`.
   */
  let linkGrid: StartGrid | null = null;

  /**
   * Follow one Link snapshot: match Ableton's tempo, and slide our playhead so
   * our bar lines sit on Link's. Rust reports `phase` against a quantum of one
   * bar — the same unit Ableton uses — so phase *is* our beat-in-bar as Ableton
   * sees it, and we only have to close the gap.
   *
   * Phase, and nothing else. It is derived from the session's own beat grid, so
   * aligning to it can never put us off the beat. The peer's *transport start*
   * is a tempting alternative — it is the one thing Link says about where their
   * loop begins — but `time_for_is_playing` is the time of an event, not of a
   * beat, so a transport started off the grid drags our whole loop off it too.
   * That was tried, and it cost the downbeat to buy a bar. Don't.
   *
   * This is the whole of M6's transport work: the transport already re-anchors
   * on tempo change, and `anchorTo` handles the phase. Nothing here knows or
   * cares which instrument is on screen.
   */
  function followLink(s: LinkState): void {
    // Link was left, or never switched on: there is no session to follow.
    // The state Rust answers with then is all zeroes; followed like any
    // other it would put beat 0 at the moment it arrived. And the grid goes
    // with the session rather than being left to grow old: before the first
    // sound of a sitting the audio clock reads 0, so a grid's age never came
    // to anything and the next Start was pinned to a session already left.
    // (`useLink` passes a leave on for exactly this; the two are a pair.)
    if (!s.enabled) {
      linkGrid = null;
      return;
    }
    const now = audio.now;
    linkClock.sync(s.clockMicros, now);
    // The instant this snapshot describes, in audio-clock terms.
    const at = linkClock.toAudioTime(s.clockMicros, now);
    linkGrid = { beat: s.phase, at };

    let moved = false;

    if (s.tempo > 0 && Math.abs(s.tempo - bpm.value) > 0.01) {
      bpm.value = s.tempo;
      moved = retune(s.tempo, now);
    }

    if (playing.value && transport.isPlaying) {
      const cur = transport.position(at).absBeat;
      const delta = phaseDelta(cur, s.phase, transport.beatsPerBar);
      if (Math.abs(delta) * transport.secPerBeat > LINK_DEADBAND) {
        transport.anchorTo(cur + delta, at);
        moved = true;
      }
    }

    // Note times are derived from the anchor, so they move with it.
    if (moved) scorer.retime(timeOf);
  }

  /** The Link grid to start against, or undefined when there isn't a live one. */
  function startGrid(now: number): StartGrid | undefined {
    if (!linkGrid || now - linkGrid.at > LINK_GRID_TTL) return undefined;
    return linkGrid;
  }

  // ------------------------------------------------------------------ input

  /**
   * Grade a strike on a lane — a pad index for pads, a MIDI pitch for piano.
   * `time` is the hit's audio-clock time; defaults to now (mouse/keyboard).
   * Hardware callers pass the converted midir timestamp. Returns the rating,
   * `"wrong"` for a strike that was charged as one, or null when nothing was
   * scored — count-in, stopped, or a strike too far off to grade but near
   * enough a note to be an attempt at it. That last one still draws a dot.
   */
  function strike(lane: number, time?: number): Rating | "wrong" | null {
    if (!playing.value) {
      // Nothing is graded off a run; on the steps screen a key may still be
      // what NOTE BY NOTE is waiting for.
      practise(lane);
      return null;
    }
    const at = time ?? audio.now;
    // Nothing is judged in the count-in — which ends where the first note can
    // first be graded, not on the first beat (`inRun`).
    if (!inRun(at, transport.timeOfAbsBeat(0))) return null;
    // A strike is judged against the notes that have been spawned, and it is
    // the frame loop that spawns them. With the window covered there are no
    // frames, so a note played on its beat in a repeat the last frame had not
    // reached hit nothing and was charged as wrong; and the first frame back
    // spawns that repeat and sweeps the same note as a miss. So a strike
    // brings its own repeat with it, and the one after, whose first note it
    // may be a moment early for. A loop region's passes too: it never ends,
    // so the frame spawns only what is in view, and with the window covered
    // every note played in a later pass was charged as wrong (First Chords,
    // an eight-bar region covered for three passes and played through: 46
    // wrong notes for none played wrong).
    const own = Math.floor(transport.position(at).absBeat / transport.loopBeats);
    if (Number.isFinite(transport.totalLoops)) spawnThrough(own + 1);
    else for (let i = Math.max(0, own); i <= own + 1; i++) scorer.spawnLoop(i, timeOf);
    const res = scorer.hit(lane, at);
    // Played along with the other hand of a one-hand step: no charge, and no
    // dot either — it is not a mistake, only not the hand being learned.
    if (res.kind === "along") return null;
    if (res.kind !== "hit") {
      // Both kinds get a dot, because both are a strike the player can see
      // they made. Only `wrong` is charged — an `ignored` one was near enough
      // a note to be an attempt at it, and that note's own miss is the
      // charge. The difference is a scoring rule, not something the eye needs
      // to be told: what it wants to know is *where* the strike landed, and
      // for an attempt that is the gap between the dot and the notehead it
      // sits beside — the timing error, drawn.
      wrongMarks.push({ lane, time: at });
      addPop(lane, "miss");
      if (res.kind === "ignored") return null;
      syncStats();
      return "wrong";
    }
    recordRating(res.instance, res.rating);
    addPop(lane, res.rating);
    syncStats();
    return res.rating;
  }

  /**
   * The player let go of a lane. Closes any hold open there and grades how
   * much of the written note they covered.
   *
   * Silent when nothing was open, which is the common case: every instant
   * note produces a release nobody is waiting for. Only a lesson that writes
   * durations has holds to close at all.
   */
  function release(lane: number, time?: number): void {
    if (!playing.value) return;
    const closed = scorer.release(lane, time ?? audio.now);
    // A dropped hold breaks the combo, so the bar has to hear about it.
    if (closed) syncStats();
  }

  /**
   * Pad under a point on the lane canvas — the gutter rows in horizontal
   * mode, where the lane headers double as playable pads. Null otherwise.
   */
  function padAtPoint(x: number, y: number): number | null {
    if (isPiano.value || settings.laneOrientation !== "horizontal") return null;
    return renderer instanceof PadLanes ? renderer.laneAt(x, y) : null;
  }

  /**
   * The loop bar of the chord block under a point on the lane canvas, or null.
   *
   * Off the renderer's own record of where it painted the ribbon, for the
   * reason `visibleBeats` is: the blocks scroll, so working the geometry out
   * again a frame later would name the wrong bar.
   */
  function chordBarAtPoint(x: number, y: number): number | null {
    return renderer?.ribbonBarAt(x, y) ?? null;
  }

  /**
   * A bar on the lane as a bar of the lesson's own pattern — the bar a chord
   * named by hand is kept against, wherever a region is showing it.
   */
  function lessonBarOnLane(bar: number): number {
    return lessonBarOf(bar, onLane.value.region, lesson.value.bars);
  }

  /** Name a bar's chord by hand, or pass null to hand it back to the notes. */
  function setChordOverride(bar: number, degree: number | null): void {
    chords_.setOverride(lesson.value.id, lessonBarOnLane(bar), degree);
  }

  /** Audio-clock time of a hardware hit, from its midir timestamp. */
  function hardwareHitTime(stampMicros: number, port: MidiMessage["port"] = "main"): number {
    return rawHitTime(stampMicros, port) - settings.latencyMs / 1000;
  }

  /**
   * The same conversion with the calibration offset left off — what the tap
   * test measures against, since applying the offset it is trying to find
   * would only ever report the residual.
   */
  function rawHitTime(stampMicros: number, port: MidiMessage["port"] = "main"): number {
    let clock = midiClocks.get(port);
    if (!clock) midiClocks.set(port, (clock = new HostClock()));
    clock.sync(stampMicros, audio.now);
    return clock.toAudioTime(stampMicros, audio.now);
  }

  // ------------------------------------------------------------------ frame

  function frame(): void {
    const now = audio.now;

    if (playing.value && transport.isPlaying) {
      const pos = transport.position(now);

      // schedule metronome clicks (count-in included) and the guide part.
      // The window always advances so toggling the click mid-run doesn't
      // replay beats that were skipped while it was off.
      const win = transport.advanceScheduler(now, LOOKAHEAD);
      if (win) {
        if (settings.volMetronome > 0) {
          for (const c of transport.clicksIn(win.from, win.to)) {
            audio.click(transport.timeOfAbsBeat(c.absBeat), c.accent);
          }
        }
        if (guide.value || accompany.value) schedulePlayback(win.from, win.to);
      }

      // Every repeat of a run is spawned once, in order, as far ahead as the
      // lane can see (the renderer's own window, so the two cannot disagree).
      // Counted rather than read off the window each frame, because the clock
      // goes on while the window is hidden: a repeat that went by whole
      // between two frames was never spawned, so its notes were never missed
      // and a run nobody played could finish clean. An endless practice
      // region has no total to protect and needs only the repeats in view.
      const span = loopSpan(pos.absBeat);
      if (Number.isFinite(transport.totalLoops)) {
        spawnThrough(span.last);
      } else {
        for (let i = span.first; i <= span.last; i++) scorer.spawnLoop(i, timeOf);
      }

      // Wrong-note dots scroll away with the music, so they are dropped once
      // they are past the lane's trailing edge — the same rule the notes get,
      // read off the renderer's own window so the two cannot disagree.
      if (wrongMarks.length > 0) {
        const behindSec =
          (renderer?.visibleBeats().behind ?? transport.loopBeats) * transport.secPerBeat;
        const cutoff = now - behindSec - 1;
        let keep = 0;
        for (const m of wrongMarks) if (m.time >= cutoff) wrongMarks[keep++] = m;
        wrongMarks.length = keep;
      }

      const missed = scorer.sweepMisses(now);
      if (missed.length > 0) {
        for (const m of missed) {
          recordRating(m, "miss");
          // A flash only for a miss still on the lane: after a gap there can
          // be a whole run's worth of them at once.
          if (m.loopIndex >= span.first) addPop(m.lane, "miss");
        }
        syncStats();
      }

      // Holds that have run to the end of their written note close themselves.
      // Overholding is not an error, so this is also what keeps a controller
      // that never sends note-off from scoring every hold as dropped.
      if (scorer.sweepHolds(now).length > 0) syncStats();

      // Let go of notes that have scrolled clear of the lane's trailing
      // edge — never nearer than that, or they would vanish while still on
      // screen. After the sweeps, so a note overdue since before a gap is
      // counted as missed before it goes.
      if (!pos.countIn && pos.loopIndex > lastLoop) {
        if (span.first > 0) scorer.pruneBefore(span.first);
        lastLoop = pos.loopIndex;
      }

      drawFrame(now, pos);
      drawOverview(pos.countIn ? null : runBeatFor(pos.absBeat));

      // The run is over: grade whatever is left and come to rest.
      if (pos.finished) finishRun();
    } else if (held) {
      // Stopped part-way: the last frame of the run, drawn from the clock it
      // was stopped on rather than the live one, so it holds still instead of
      // scrolling on without a transport behind it.
      drawFrame(held.now, held.pos);
      // Never a count-in — `stop` refuses to hold one — so the strip always
      // has a beat to mark.
      drawOverview(runBeatFor(held.pos.absBeat));
    } else if (learnView.value) {
      // The steps screen: the step written out, and LISTEN or NOTE BY NOTE
      // over it. The strip is not shown there.
      if (listen) tickListen(now);
      drawFrame(now, null, learnFrame(now));
    } else {
      // Parked one count-in before the run: the strip's rectangle is clamped
      // to the run, so it still covers exactly the slice of it the lane is
      // previewing — which now starts at beat 0 rather than behind it.
      drawFrame(now, null);
      // A page has no lead-in to preview: it waits at the run's first beat.
      drawOverview(onLane.value.region || pageOn.value ? runBeatFor(0) : idleAbsBeat());
    }

    raf = requestAnimationFrame(frame);
  }

  /**
   * A note the app plays for a lane: the drum voice for pads, the pitch for
   * piano. The guide, the other hand of a one-hand step and LISTEN are all
   * this one voice — same level, same length, same bus — so a one-hand step
   * with nobody playing sounds exactly like the both-hands lesson with the
   * guide up; given a voice of its own, the other hand was heard as a
   * different instrument. The guide's bus, so it can sit under your playing
   * without dragging your own hits down — and the notes bus only when that
   * fader is at zero, since the other hand plays whether the guide is wanted
   * or not.
   */
  function playLane(lane: number, at: number): void {
    if (isPiano.value) audio.playNote(lane, at, 0.4, 0.9, guide.value ? "guide" : "notes");
    else audio.playDrum(PADS[lane].type, at, 0.45, "guide");
  }

  /**
   * What the app plays under the run: the guide part, quietly, when its fader
   * is up — so the player can hear what to aim for — and the other hand of a
   * one-hand step, always.
   *
   * Off the pattern the transport is playing — the scorer's own list — so a
   * loop region schedules its own notes and not the lesson's from beat 0, and
   * a region being dragged on the strip is not heard until the restart that
   * makes it the one playing.
   */
  function schedulePlayback(fromBeat: number, toBeat: number): void {
    const lb = transport.loopBeats;
    const start = Math.max(fromBeat, 0);
    const firstLoop = Math.floor(start / lb);
    // Never past the run's last pass: the window reaches a second ahead, and
    // the end of a run would otherwise queue a second of a pass that never
    // comes.
    const lastLoopIdx = Math.min(Math.ceil(toBeat / lb) - 1, transport.totalLoops - 1);
    for (let L = firstLoop; L <= lastLoopIdx; L++) {
      for (const t of scorer.targets) {
        const ab = L * lb + t.beat;
        if (ab < start || ab >= toBeat) continue;
        if (t.accompaniment || guide.value) playLane(t.lane, transport.timeOfAbsBeat(ab));
      }
    }
  }

  /**
   * Silence what the app has queued ahead of the playhead. The other hand is
   * on the notes bus, so a one-hand step clears that too — otherwise up to a
   * second of it would play on after the run has stopped.
   */
  function cancelPlayback(): void {
    if (accompany.value) audio.cancelScheduled("metronome", "guide", "notes");
    else audio.cancelScheduled("metronome", "guide");
  }

  /**
   * End of the run. A lesson is finite now, so this is where it is judged:
   * on the accuracy over the whole thing, not on a single repeat. Tempo stays
   * the player's to set — nothing here changes it.
   */
  function finishRun(): void {
    // Anything still unresolved at the end is a miss, and anything still held
    // was held to the end of the run.
    const missed = scorer.sweepMisses(audio.now + 1);
    for (const m of missed) recordRating(m, "miss");
    scorer.closeAllHolds();
    syncStats();

    const acc = scorer.accuracy;
    // One hand's runs are a history of their own: a right hand alone and both
    // hands together are different exercises, and one chart mixing them would
    // climb and fall with whichever was played last.
    const historyKey = stepKey(lesson.value.id, hand.value);
    // Read the previous best *before* recording, or this run would be its own
    // predecessor and nothing could ever be a new best.
    const previousBest = history.best(historyKey);
    history.record(historyKey, acc);

    // A step of a song counts towards it — at the lesson's own tempo only.
    // Progress is read on either side of the record so the summary can say
    // what this run changed, not just where things stand.
    const course = courses.courseOf(lesson.value.id);
    let step: StepReport | null = null;
    if (course) {
      const before = courses.progressOf(course.id);
      courses.record(course.id, historyKey, acc, transport.bpm, lesson.value.bpm);
      step = stepReport(
        course,
        before,
        courses.progressOf(course.id),
        lesson.value.id,
        qualifies(transport.bpm, lesson.value.bpm),
        hand.value,
        lessons.stepHandsOf,
      );
    }
    runResult.value = {
      accuracy: acc,
      bestCombo: scorer.bestCombo,
      previousBest,
      tally: { ...scorer.tally },
      holds: { ...scorer.holdTally },
      wrong: scorer.wrongCount,
      attempts: [...history.attempts(historyKey)],
      bpm: shownTempo(transport.bpm),
      step,
      cleared: course === null && clearsLesson(acc, transport.bpm, lesson.value.bpm),
      lanes: weakestLanes(scorer.laneStats()).map((l) => ({
        ...l,
        hue: Math.max(0, lanes.value.indexOf(l.lane)),
      })),
    };

    transport.stop();
    playing.value = false;
    // A finished run is not held: the summary covers the lane, and behind it
    // the lesson is parked and ready.
    running.value = null;
    // A run that played to its end has nothing queued past it (see
    // `schedulePlayback`), so the notes bus is left alone and the last chord
    // rings out rather than being cut off under the summary.
    audio.cancelScheduled("metronome", "guide");

    showToast(`${runResult.value.cleared ? "Lesson cleared at" : "Run complete —"} ${Math.round(acc * 100)}%`);
  }

  // -------------------------------------------------------------- feedback

  /**
   * Record a rating against the note of the *run* it belongs to — the strip
   * draws the whole run and keys its dots `pass:index` into the lesson's own
   * pattern.
   *
   * An instance is numbered within whatever pattern is playing. Looping, that
   * is the region's own list, so it is put back through the region's `sources`
   * to reach the dot the strip is drawing. The pass is dropped on the way: the
   * strip shows one dot per note of the run, and the latest time round is what
   * it should be saying about it.
   */
  function recordRating(inst: NoteInstance, rating: Rating): void {
    const sources = running.value?.sources;
    if (!sources) {
      runRatings.set(inst.id, rating);
      return;
    }
    const src = sources[inst.index];
    if (src) runRatings.set(`${src.loopIndex}:${src.index}`, rating);
  }

  function syncStats(): void {
    accuracy.value = Math.round(scorer.accuracy * 100);
    combo.value = scorer.combo;
    bestCombo.value = scorer.bestCombo;
  }

  function addPop(lane: number, rating: Rating): void {
    // Only the keyboard shows them; a pad's flash is the lane's own.
    if (!isPiano.value) return;
    const id = popId++;
    pops.value = [...pops.value, { id, lane, rating }];
    const t = window.setTimeout(() => {
      pops.value = pops.value.filter((p) => p.id !== id);
      timers.delete(t);
    }, FLASH_MS);
    timers.add(t);
  }

  function showToast(msg: string): void {
    toast.value = msg;
    const t = window.setTimeout(() => {
      if (toast.value === msg) toast.value = null;
      timers.delete(t);
    }, 2600);
    timers.add(t);
  }

  // ------------------------------------------------------------- lifecycle

  // Switching lessons returns the trainer to a ready state for the new one —
  // and so does editing one, which replaces the lesson object: a new tempo has
  // to reach the transport, and the transport is only built here.
  //
  // Changing hand is the same: the other hand's notes stop being graded, or
  // start, and the scorer is only built here.
  watch([() => lesson.value, hand], () => resetForLesson());

  // Rebuild the renderer when the canvas mounts/swaps, the instrument changes
  // (pads ↔ piano use different canvases and renderers), or the view mode does.
  watch([canvasEl, overviewEl ?? ref(null), isPiano, sheetOn, pageOn, notationReady, learnView], () =>
    buildRenderer(),
  );

  // The steps screen is no place for a loop region — it is a run's practice,
  // planted in the run's bars — and LISTEN and NOTE BY NOTE belong to it alone.
  watch(learnOn, (on) => {
    if (on) setLoop(false);
    else {
      endListening(true);
      setNoteByNote(false);
    }
  });

  onMounted(() => {
    raf = requestAnimationFrame(frame);
  });

  onUnmounted(() => {
    cancelAnimationFrame(raf);
    for (const t of timers) window.clearTimeout(t);
    timers.clear();
  });

  return {
    lesson,
    hand,
    gradedCount,
    playing,
    runComplete,
    runResult,
    bpm,
    bpmLabel,
    accuracy,
    combo,
    bestCombo,
    toast,
    pops,
    isPiano,
    pianoRange,
    lessonPitches,
    pitchNames,
    totalLoops,
    linkQuantum,
    sheetAvailable,
    pageOn,
    notationOn,
    keyFifths,
    autoKey,
    play,
    stop,
    forgetMarksSince,
    setBpm,
    followLink,
    strike,
    release,
    padAtPoint,
    park,
    leave,
    loopOn,
    region,
    runBars,
    setLoop,
    setLoopRegion,
    stripBarAtPoint,
    stripGrabAt,
    derivedChords,
    chordOverrides,
    chordBarAtPoint,
    lessonBarOnLane,
    setChordOverride,
    hardwareHitTime,
    rawHitTime,
    forgetMidiClocks,
    twoHands,
    learnInsets,
    listening,
    listenKeys,
    setListening,
    noteByNote,
    setNoteByNote,
    walkIndex,
    onsets,
    cuedKeys,
    scrollLearn,
  };
}
