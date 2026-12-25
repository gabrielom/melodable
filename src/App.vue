<script setup lang="ts">
/**
 * The app shell. Two screens — pick a lesson (HomeScreen), or practise it —
 * with a single transport bar that doubles as the macOS titlebar.
 *
 * One engine, two views: `useTrainer` owns the transport, scorer and canvas
 * loop for both pads and piano. Hardware, computer-keyboard and mouse hits all
 * route through the same scorer; hardware hits are graded at their midir
 * timestamp mapped onto the audio clock, never at handler time.
 */
import { ref, shallowRef, computed, watch, nextTick, onMounted, onUnmounted } from "vue";
import { useSettings, type LaneMode, type PadLayout, type Spacing } from "@/stores/settings";
import { useLessons } from "@/stores/lessons";
import { useMidi } from "@/composables/useMidi";
import { useLink } from "@/composables/useLink";
import { useTrainer } from "@/composables/useTrainer";
import { AudioEngine, type Bus } from "@/engine/audio";
import { PADS, PAD_KEY_MAP, PIANO_KEY_MAP, noteToPad, padLaneOf } from "@/engine/gm";
import { parseMidiFile, midiToLesson, type ParsedMidi } from "@/engine/midi-file";
import { TEMPO_MAX, TEMPO_MIN, shownTempo } from "@/engine/types";
import type { MidiMessage, InstrumentType } from "@/engine/types";

import DeviceMenu from "@/components/DeviceMenu.vue";
import MidiMonitor from "@/components/MidiMonitor.vue";
import HomeScreen from "@/components/HomeScreen.vue";
import { useCourses } from "@/stores/courses";
import { useHistory } from "@/stores/history";
import { useChords } from "@/stores/chords";
import ImportDialog from "@/components/ImportDialog.vue";
import CalibrationDialog from "@/components/CalibrationDialog.vue";
import { useCalibration } from "@/composables/useCalibration";
import { clampLatency } from "@/engine/calibration";
import { keyName } from "@/engine/notation";
import { chordName, diatonicTriad, romanOf } from "@/engine/harmony";
import RunSummary from "@/components/RunSummary.vue";
import StepsColumn from "@/components/StepsColumn.vue";
import KeyMenu from "@/components/KeyMenu.vue";
import { songState } from "@/engine/course";
import { HAND_TITLE, type StepHand } from "@/engine/hands";
import { type LessonEdit } from "@/engine/lesson-edit";
import { barsWords, cardIndex, learnAside, playedWords, stepCards } from "@/components/steps";
import { reachesTrainer, portToOpen } from "@/engine/midi-port";
import { linkTip } from "@/engine/link-status";
import { EdgeWatcher } from "@/engine/edge-gesture";
import { isTauri } from "@/composables/tauri";
import { otherKind, type LogRow } from "@/components/midi-log";
import PianoKeyboard from "@/views/piano/PianoKeyboard.vue";
import BarTooltip from "@/components/BarTooltip.vue";

const settings = useSettings();
const lessons = useLessons();
const audio = new AudioEngine();

/** Pads or piano: the current lesson's, which is what the whole screen follows. */
const instrument = computed(() => lessons.current.instrument);

/**
 * Two screens: pick a lesson, or practise it. The trainer has no lesson
 * header of its own — the X in the transport bar comes back here.
 */
const view = ref<"home" | "trainer">("home");

function openLesson(index: number) {
  lessons.selectIndex(index);
  onSteps.value = false;
  view.value = "trainer";
}

const courses = useCourses();

/**
 * A song's steps screen (turn 14, 14a–14c): the column of its steps down the
 * right, the step on screen written out beside it to learn before a run.
 * Opening a song puts it up; a run hides it; ✕, Esc or the end of the run
 * bring it back. Only ever up for a step of a song — a plain lesson has no
 * steps to show.
 */
const onSteps = ref(false);

/** The song the lesson on screen is a step of, if it is one. */
const song = computed(() => courses.courseOf(lessons.current.id));
/** Where the song stands: its steps, which are passed, which it suggests. */
const songNow = computed(() => {
  const c = song.value;
  return c ? songState(c, courses.progressOf(c.id), lessons.stepHandsOf) : null;
});
/** Every step a card, in the order the song is learned. */
const cards = computed(() =>
  songNow.value ? stepCards(songNow.value, lessons.byId) : [],
);
/** The card of the step on screen. */
const selectedCard = computed(() => cardIndex(cards.value, lessons.current.id, lessons.hand));

const stepsShown = computed(() => view.value === "trainer" && onSteps.value && song.value !== null);

/** Choose a step: it is written out beside the column, ready to learn and to start. */
function selectStep(lessonId: string, hand: StepHand) {
  lessons.selectId(lessonId, hand);
  onSteps.value = true;
}
/** How many sections of each song are complete — edit mode names it on the card. */
const songsComplete = computed<Record<string, number>>(() =>
  Object.fromEntries(
    courses.courses.map((c) => [
      c.id,
      songState(c, courses.progressOf(c.id), lessons.stepHandsOf).passedCount,
    ]),
  ),
);

/**
 * Open a song on its steps screen, at the step it suggests: the first part
 * not yet complete at its first step not yet passed, or the full song once
 * all is.
 */
function openSong(courseId: string) {
  const c = courses.courses.find((x) => x.id === courseId);
  if (!c) return;
  const st = songState(c, courses.progressOf(c.id), lessons.stepHandsOf);
  const at = st.suggested ?? c.lessonIds.length - 1;
  lessons.selectId(c.lessonIds[at], st.suggestedHand ?? "BOTH");
  onSteps.value = true;
  view.value = "trainer";
}

/**
 * Edit mode on home: switched from the pencil in the home bar, and nothing of
 * it is drawn until it is on. Every card becomes a form for its own name,
 * description, tempo and key, and an imported clip can be deleted. It no
 * longer combines lessons into songs (the user's word, 23 Dec 2026): songs
 * come as song files built into the app.
 */
const editing = ref(false);

/**
 * Delete an imported clip (handoff 16a), held for a second on its card in
 * edit mode. Only an import (`isDeletable`, which the lessons store asks).
 * Its run history and the chords named on it go with it — kept under an id
 * nothing will ever use again, they would only be weight in the store. There
 * is no undo; the hold is the confirmation.
 */
const runHistory = useHistory();
const namedChords = useChords();
function deleteLesson(lessonId: string) {
  if (!lessons.removeLesson(lessonId)) return;
  runHistory.forget(lessonId);
  namedChords.forget(lessonId);
}

/**
 * A song's name and description are its own. Its tempo and key belong to its
 * sections — the trainer plays and grades each section by its own lesson — so
 * setting them on the song sets them on every section, which is what a song
 * being one piece means.
 */
function editSong(courseId: string, edit: LessonEdit) {
  const c = courses.courses.find((x) => x.id === courseId);
  if (!c) return;
  if (edit.name !== undefined || edit.hint !== undefined) {
    courses.editCourse(courseId, { name: edit.name, hint: edit.hint });
  }
  if (edit.bpm !== undefined || edit.key !== undefined) {
    const shared: LessonEdit = {};
    if (edit.bpm !== undefined) shared.bpm = edit.bpm;
    if (edit.key !== undefined) shared.key = edit.key;
    lessons.editLessons(c.lessonIds, shared);
  }
}

// Editing is a home-screen mode; leaving home ends it.
watch(view, (v) => {
  if (v !== "home") editing.value = false;
});

/** What the home grid shows: a song counts once, and its steps not at all. */
const cardCount = computed(() => {
  const inSong = courses.members();
  return lessons.lessons.filter((l) => !inSong.has(l.id)).length + courses.courses.length;
});

function goHome() {
  // Stopping holds the run's last frame on the lane; leaving ends that hold,
  // so re-opening a lesson shows what you are about to play rather than where
  // you left off last sitting. Left from the summary of a run that cleared its
  // lesson, home has the next one chosen.
  leave();
  onSteps.value = false;
  view.value = "home";
}

/**
 * The bar's ✕: back one level (turn 14, 14b). A plain lesson goes back to the
 * lessons. A step of a song goes back to its steps — from a run, stopping it;
 * from a held or parked lane — and from the steps, to the lessons. With the
 * results of a run up beside the steps, ✕ puts them away first.
 */
function back() {
  if (!song.value) return goHome();
  if (stepsShown.value) {
    if (runComplete.value) return park();
    return goHome();
  }
  if (playing.value) stop();
  park();
  onSteps.value = true;
}

// ------------------------------------------------------------- MIDI import
// The parsed clip is kept and re-projected whenever the chosen instrument
// changes, so the preview updates live between Pads and Piano.
const fileInput = ref<HTMLInputElement | null>(null);
const importOpen = ref(false);
const importFileName = ref("");
const importError = ref<string | null>(null);
// Shallow: the parsed file is read and never changed, and a clip is thousands
// of notes that would each be wrapped to no purpose.
const importParsed = shallowRef<ParsedMidi | null>(null);
/** The instrument picked in the dialog; none until then, and the clip's own is read. */
const importInstrument = ref<InstrumentType>();
/** Reassignments made in the dialog's mapping table, by source pitch. */
const importPadOverrides = ref<Record<number, number>>({});

const importResult = computed(() => {
  if (!importParsed.value) return null;
  try {
    const result = midiToLesson(importParsed.value, importFileName.value, {
      instrument: importInstrument.value,
      padOverrides: importPadOverrides.value,
    });
    return { ...result, error: null };
  } catch (err) {
    // A file that parses and cannot be a lesson (it has no notes) says why.
    return { lesson: null, analysis: null, error: err instanceof Error ? err.message : String(err) };
  }
});
const importAnalysis = computed(() => importResult.value?.analysis ?? null);

function openImport() {
  fileInput.value?.click();
}

async function onImportFile(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = ""; // allow re-picking the same file
  if (!file) return;

  importFileName.value = file.name;
  importError.value = null;
  importParsed.value = null;
  importPadOverrides.value = {};
  try {
    // No instrument picked yet: the toggle shows the one read off the clip
    // (`analysis.instrument`) until the user overrides it.
    importInstrument.value = undefined;
    importParsed.value = parseMidiFile(await file.arrayBuffer());
  } catch (err) {
    importError.value = err instanceof Error ? err.message : String(err);
  }
  importOpen.value = true;
}

function confirmImport(payload: { name: string; bpm: number }) {
  const built = importResult.value;
  if (built?.lesson) lessons.addLesson({ ...built.lesson, name: payload.name, bpm: payload.bpm });
  closeImport();
}

function closeImport() {
  importOpen.value = false;
  importParsed.value = null;
  importError.value = null;
  importPadOverrides.value = {};
}

const activeNotes = ref<Map<number, number>>(new Map());
const log = ref<LogRow[]>([]);

const laneCanvas = ref<HTMLCanvasElement | null>(null);
const overviewCanvas = ref<HTMLCanvasElement | null>(null);
const {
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
} = useTrainer(audio, laneCanvas, overviewCanvas, stepsShown);

// A run hides the steps — it is the step for real, and the lane takes the
// screen — and the end of one brings them back, with its results beside them.
watch(playing, (on) => {
  if (on) onSteps.value = false;
});
watch(runComplete, (done) => {
  if (done && song.value) onSteps.value = true;
});

/** A song's run has ended and its results stand beside the steps. */
const resultsShown = computed(() => stepsShown.value && runComplete.value && runResult.value !== null);

/** The columns down the right of the stage, as the body's grid lays them out. */
const SIDE_W = 340;
const bodyColumns = computed(() =>
  [
    "minmax(0, 1fr)",
    resultsShown.value ? `${SIDE_W}px` : null,
    stepsShown.value ? `${SIDE_W}px` : null,
    settings.monitorOpen && view.value === "trainer" ? "268px" : null,
  ]
    .filter(Boolean)
    .join(" "),
);

// ------------------------------------------------------------- learn view
/**
 * The step written out, on the steps screen: captions over it, LISTEN and
 * NOTE BY NOTE under it (turn 14, 14a and 14c). Piano only; a pads step keeps
 * the lane parked, as it always was.
 */
const learnShown = computed(() => stepsShown.value && isPiano.value);
const learnCard = computed(() => cards.value[selectedCard.value] ?? null);
/** "G LEFT HAND · ONE BAR, PLAYED 13 TIMES" — and "IN THE RUN" where there is room. */
const learnCaption = computed(() => {
  const c = learnCard.value;
  if (!c) return "";
  return `${c.title.toUpperCase()} · ${barsWords(lesson.value.bars)}${playedWords(totalLoops.value)}`;
});
const learnAsideText = computed(() =>
  learnAside({
    hand: hand.value,
    twoHands: twoHands.value,
    listening: listening.value,
    noteByNote: noteByNote.value,
    bpm: bpm.value,
  }),
);
/** The stage is pages, two on a desk with no keyboard — not when a step is being learned. */
const pageStage = computed(() => pageOn.value && !learnShown.value);

/** What the bar's ✕ does from where you are. */
const backLabel = computed(() => {
  if (!song.value) return "Back to lessons";
  if (!stepsShown.value) return "Back to the steps";
  return resultsShown.value ? "Back to the step" : "Back to lessons";
});

/** The card whose step the run just passed, while its results are up: `JUST PASSED`. */
const justPassedCard = computed(() => {
  const st = runResult.value?.step;
  if (!resultsShown.value || !st?.justPassed) return null;
  const i = cardIndex(cards.value, st.steps[st.index].lessonId, st.hand);
  return i >= 0 ? i : null;
});

/** The keys lit on the keyboard: those held down, and those LISTEN is sounding. */
const keysLit = computed(() => {
  if (listenKeys.value.length === 0) return activeNotes.value;
  const m = new Map(activeNotes.value);
  for (const k of listenKeys.value) if (!m.has(k)) m.set(k, 100);
  return m;
});

/**
 * The captions and the tools are laid over the canvas, and the music is set
 * in the room between them: the trainer is told how much each takes.
 */
const learnHead = ref<HTMLElement | null>(null);
const learnTools = ref<HTMLElement | null>(null);
const insetObserver =
  typeof ResizeObserver !== "undefined"
    ? new ResizeObserver(() => {
        learnInsets.top = learnHead.value?.offsetHeight ?? 0;
        learnInsets.bottom = learnTools.value?.offsetHeight ?? 0;
      })
    : null;
watch([learnHead, learnTools], ([head, tools], [oldHead, oldTools]) => {
  if (oldHead) insetObserver?.unobserve(oldHead);
  if (oldTools) insetObserver?.unobserve(oldTools);
  if (head) insetObserver?.observe(head);
  if (tools) insetObserver?.observe(tools);
  learnInsets.top = head?.offsetHeight ?? 0;
  learnInsets.bottom = tools?.offsetHeight ?? 0;
});

async function toggleListen() {
  await ensureAudio();
  setListening(!listening.value);
}

/** The wheel over the learn view scrolls a long step; lines are a row of type. */
function onLaneWheel(e: WheelEvent) {
  if (!learnShown.value) return;
  const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
  scrollLearn(e.deltaX * k, e.deltaY * k);
}

/** Up and down the column, one card at a time. */
function stepBy(delta: number) {
  const next = cards.value[selectedCard.value + delta];
  if (next) selectStep(next.lessonId, next.hand);
}

// ------------------------------------------------------------- calibration
// A before-a-run decision, like the instrument switch and Link, so it lives on
// the home bar (see CLAUDE.md). The tap test needs audio running and hardware
// timestamps, so it is fed from `onMidiMessage` rather than from the scorer.
const calOpen = ref(false);
const calibration = useCalibration(audio);

async function openCalibration() {
  await ensureAudio();
  calOpen.value = true;
}

function closeCalibration() {
  calibration.cancel();
  calOpen.value = false;
}

function setLatency(ms: number) {
  settings.latencyMs = clampLatency(ms);
}

// ------------------------------------------------------------ Ableton Link
// Link shares tempo and phase with Ableton; the trainer's loop rides its grid.
// The quantum is one bar — the unit Ableton uses — so our bar lines are ones
// Ableton agrees on, and which of its bars the run enters on is the player's
// to choose by when they press Start.
const {
  available: linkAvailable,
  enabled: linkOn,
  peers: linkPeers,
  refused: linkRefused,
  status: linkStatus,
  probe: probeLink,
  setEnabled: setLinkEnabled,
  proposeTempo: proposeLinkTempo,
} = useLink(followLink);

function toggleLink() {
  void setLinkEnabled(!linkOn.value, linkQuantum.value, bpm.value);
}

/**
 * What the toggle says, and when it says it unasked (handoff 16b): a join
 * that was refused, and a session that has stayed empty, raise the toggle's
 * own tip for a few seconds — the explanation lives in the bar's tooltips,
 * and a tooltip nobody points at would never be read. Only where the toggle
 * is: it is on the home bar alone, and a session left on during a run is
 * not interrupted.
 */
const linkTipText = computed(() => linkTip(linkStatus.value, linkPeers.value, linkRefused.value));
const linkButton = ref<HTMLElement | null>(null);
const barTips = ref<InstanceType<typeof BarTooltip> | null>(null);
watch(linkStatus, (s, was) => {
  if (s === was || (s !== "alone" && s !== "refused")) return;
  void nextTick(() => {
    if (linkButton.value) barTips.value?.announce(linkButton.value);
  });
});

// A lesson in another time signature means another bar length — re-agree it.
watch(linkQuantum, (q) => {
  if (linkOn.value) void setLinkEnabled(true, q, bpm.value);
});

let logId = 0;
let lastLogTime = 0;
const MAX_LOG = 60;

// ---------------------------------------------------------------- audio init

/**
 * Browsers require a gesture before audio can start. Asked of the engine
 * each time, and not remembered here: audio that has stopped running since
 * (the system can suspend it) is started again by the next strike or Start.
 * A flag set on the first start never asked again, and the audio clock, and
 * with it the run, stood still until the app was reloaded. A strike waits
 * for the audio: sent on at once, it would be graded against a clock that
 * is not moving.
 */
async function ensureAudio() {
  if (!audio.ready) await audio.init();
}

async function onPlay() {
  await ensureAudio();
  play();
}

/** In horizontal pads mode the lane headers are the playable pads. */
function onLanePointer(e: PointerEvent) {
  const el = e.currentTarget as HTMLCanvasElement;
  const r = el.getBoundingClientRect();
  const x = e.clientX - r.left;
  const y = e.clientY - r.top;
  // The ribbon first: it sits under the field, so a click there is never also
  // a click on a pad.
  if (openChordMenu(e, x, y, r)) return;
  const pad = padAtPoint(x, y);
  if (pad !== null) {
    e.preventDefault();
    void triggerPad(pad, 110, "click");
  }
}

/**
 * Moving and resizing the loop region on the mini strip.
 *
 * The strip is a canvas, so there is nothing to hit-test against but the
 * geometry the renderer last drew — which is what it records for exactly this.
 * A grab is one of three things: an edge, which resizes; the body, which
 * moves; or the ground outside, which does nothing. **Whole bars throughout**:
 * a region is snapped to the bar as it is dragged rather than on release, so
 * what you see under the pointer is what you will get.
 *
 * Nothing is committed until the pointer is let go. While playing, committing
 * re-enters the run, and doing that on every pixel of a drag would be
 * unusable.
 */
type StripDrag = {
  grab: "from" | "to" | "body";
  /** Bar the pointer went down on, for the body's own offset. */
  atBar: number;
  start: { fromBar: number; bars: number };
};
const stripDrag = ref<StripDrag | null>(null);
const loopCursor = ref<"edge" | "body" | null>(null);

/** A pointer event's x within the strip. */
const stripX = (e: PointerEvent) =>
  e.clientX - (e.currentTarget as HTMLCanvasElement).getBoundingClientRect().left;

function onStripDown(e: PointerEvent) {
  if (!loopOn.value || !region.value) return;
  const el = e.currentTarget as HTMLCanvasElement;
  const x = stripX(e);
  const grab = stripGrabAt(x);
  const bar = stripBarAtPoint(x);
  if (!grab || bar === null) return;
  e.preventDefault();
  el.setPointerCapture(e.pointerId);
  stripDrag.value = { grab, atBar: bar, start: { ...region.value } };
}

function onStripMove(e: PointerEvent) {
  const drag = stripDrag.value;
  if (!drag) {
    // Not dragging: just say what the pointer is over, so the cursor can.
    if (!loopOn.value) return;
    const grab = stripGrabAt(stripX(e));
    loopCursor.value = grab === "body" ? "body" : grab ? "edge" : null;
    return;
  }
  const raw = stripBarAtPoint(stripX(e));
  if (raw === null) return;
  const s = drag.start;
  if (drag.grab === "body") {
    // Moving: the length is what you set, so it is kept and the position gives
    // way at the ends — which is what `clampRegion` does on its own.
    setLoopRegion({ fromBar: s.fromBar + (raw - drag.atBar), bars: s.bars }, false);
    return;
  }
  // Resizing: the *other* edge is held still, so this one is clamped to the
  // run here rather than left to `clampRegion` — its rule preserves the length
  // and slides the region, which for a drag on one edge would haul the far one
  // along behind it.
  const bar = Math.max(0, Math.min(raw, runBars.value - 1));
  if (drag.grab === "from") {
    const end = s.fromBar + s.bars;
    const from = Math.min(bar, end - 1);
    setLoopRegion({ fromBar: from, bars: end - from }, false);
  } else {
    setLoopRegion({ fromBar: s.fromBar, bars: Math.max(1, bar + 1 - s.fromBar) }, false);
  }
}

function onStripUp(e: PointerEvent) {
  if (!stripDrag.value) return;
  const el = e.currentTarget as HTMLCanvasElement;
  if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
  stripDrag.value = null;
  // Committed once, at the end: while playing this re-enters the run, and
  // doing that on every pixel of a drag would be unusable.
  if (region.value) setLoopRegion({ ...region.value }, true);
}

function onStripHoverOut() {
  if (!stripDrag.value) loopCursor.value = null;
}

/**
 * Naming a bar's chord by hand.
 *
 * The ribbon is derived, and derivation from a melody has a floor it cannot
 * get under: two chords can be the *same pitch classes* — B6 and G#m7, E6 and
 * C#m7 — so which one a bar is depends on an accompaniment an imported clip
 * does not carry. The derivation names its answer confidently and is sometimes
 * wrong; this is where the player says so.
 *
 * The menu is placed where the block is rather than in the bar, because the
 * block is what it is about and there is a whole stage of room under it.
 */
const chordMenu = ref<{ bar: number; x: number; y: number } | null>(null);

function openChordMenu(e: PointerEvent, x: number, y: number, r: DOMRect): boolean {
  const bar = chordBarAtPoint(x, y);
  if (bar === null) return false;
  e.preventDefault();
  chordMenu.value = { bar, x: r.left + x, y: r.top + y };
  return true;
}

/** The seven triads of the key, as the menu lists them. */
const chordChoices = computed(() =>
  [1, 2, 3, 4, 5, 6, 7].map((degree) => {
    const c = diatonicTriad(degree, keyFifths.value);
    return { degree, roman: romanOf(c), name: chordName(c, keyFifths.value) };
  }),
);

/**
 * What `AUTO` names the bar the menu is open on: the reading of its notes,
 * whatever is set by hand. It read the ribbon's own list, which has the bars
 * named by hand laid over it — so once a bar was named `V`, the `AUTO` row
 * said `V` too, and no longer what choosing it would give back.
 */
const chordMenuDerived = computed(() => {
  const bar = chordMenu.value?.bar;
  if (bar === undefined) return null;
  const c = derivedChords.value[bar];
  return c ? `${romanOf(c)} · ${chordName(c, keyFifths.value)}` : null;
});

function pickChord(degree: number | null) {
  if (chordMenu.value) setChordOverride(chordMenu.value.bar, degree);
  chordMenu.value = null;
}

// ------------------------------------------------------------------- tempo
// The design replaces the slider with a recessed readout you drag: a compact
// control that still gives fine adjustment, which a 54px slider could not.
//
// Its range is `TEMPO_MIN`/`TEMPO_MAX`, shared with the import dialog — see
// the constants. It used to carry its own 50-160, which silently capped any
// clip imported faster than that.
/** Pixels of vertical drag per BPM. Up is faster. */
const TEMPO_PX_PER_BPM = 3;

function applyTempo(v: number) {
  const clamped = Math.min(TEMPO_MAX, Math.max(TEMPO_MIN, shownTempo(v)));
  setBpm(clamped);
  // Linked, the readout drives the session too; Link's next snapshot confirms it.
  void proposeLinkTempo(clamped);
}

/**
 * How far the pointer may wander before a press counts as a drag rather than
 * a click. Also stops a one-pixel tremor on mousedown from nudging the tempo.
 */
const TEMPO_DRAG_SLOP = 3;

const tempoEditing = ref(false);
const tempoDraft = ref("");
const tempoInput = ref<HTMLInputElement | null>(null);

/** Click the readout to type a tempo outright, instead of dragging to it. */
function beginTempoEdit() {
  tempoDraft.value = bpmLabel.value.toFixed(1);
  tempoEditing.value = true;
  void nextTick(() => {
    tempoInput.value?.focus();
    tempoInput.value?.select();
  });
}

function commitTempoEdit() {
  if (!tempoEditing.value) return;
  tempoEditing.value = false;
  // Accept a comma decimal, and a bare "120" as readily as "120.0".
  const v = Number.parseFloat(tempoDraft.value.replace(",", "."));
  if (Number.isFinite(v)) applyTempo(v);
}

function cancelTempoEdit() {
  tempoEditing.value = false;
}

function onTempoDragStart(e: PointerEvent) {
  if (tempoEditing.value) return;
  const el = e.currentTarget as HTMLElement;
  const startX = e.clientX;
  const startY = e.clientY;
  const startBpm = bpm.value;
  let dragging = false;
  el.setPointerCapture(e.pointerId);

  const move = (ev: PointerEvent) => {
    if (!dragging) {
      const moved = Math.abs(ev.clientY - startY) + Math.abs(ev.clientX - startX);
      if (moved <= TEMPO_DRAG_SLOP) return;
      dragging = true;
    }
    applyTempo(startBpm + (startY - ev.clientY) / TEMPO_PX_PER_BPM);
  };
  const up = (ev: PointerEvent) => {
    // Guarded: a cancelled pointer is no longer active, and releasing one that
    // is not throws — which would leave the three listeners below attached.
    if (el.hasPointerCapture(ev.pointerId)) el.releasePointerCapture(ev.pointerId);
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", up);
    el.removeEventListener("pointercancel", up);
    // A press that never turned into a drag is a click: open the field.
    if (!dragging && ev.type === "pointerup") beginTempoEdit();
  };
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
}

/** Keyboard equivalent, so the control isn't mouse-only. */
function onTempoKey(e: KeyboardEvent) {
  // While typing, the arrows belong to the caret.
  if (tempoEditing.value) return;
  if (e.key === "Enter" || e.key === " ") {
    beginTempoEdit();
    e.preventDefault();
    return;
  }
  const step = e.shiftKey ? 0.1 : 1;
  if (e.key === "ArrowUp" || e.key === "ArrowRight") applyTempo(bpm.value + step);
  else if (e.key === "ArrowDown" || e.key === "ArrowLeft") applyTempo(bpm.value - step);
  else return;
  e.preventDefault();
}

// ------------------------------------------------------------------ logging

function pushLog(
  kind: string,
  note: number,
  velocity: number,
  channel: number,
  source: LogRow["source"],
) {
  const now = performance.now();
  const delta = lastLogTime ? Math.round(now - lastLogTime) : 0;
  lastLogTime = now;
  log.value = [
    { id: logId++, kind, note, velocity, channel, delta, source },
    ...log.value,
  ].slice(0, MAX_LOG);
}

/**
 * A line of words in the monitor, marked with the port it is about: what
 * became of the DAW port, or why a grab at the corners was not taken.
 */
function pushNotice(text: string, source: LogRow["source"] = "daw") {
  log.value = [
    { id: logId++, kind: "notice", note: 0, velocity: 0, channel: 0, delta: 0, source, text },
    ...log.value,
  ].slice(0, MAX_LOG);
}

// ----------------------------------------------------------------- triggers

/**
 * A pad strike from any source: sound, then the scorer grades it.
 * `hitTime` is the audio-clock hit time; omitted for mouse/keyboard, where
 * "now" is the best estimate we have.
 *
 * In external-sound mode the synth stays silent — the controller is routed
 * through the DAW (Ableton), which makes the sound; we only track it.
 */
async function triggerPad(
  index: number,
  velocity = 110,
  source: LogRow["source"] = "click",
  hitTime?: number,
) {
  await ensureAudio();
  const pad = PADS[index];
  if (!pad) return;
  if (settings.soundOutput === "internal") {
    audio.playDrum(pad.type, undefined, Math.max(0.25, velocity / 127));
  }
  if (source !== "hardware") pushLog("noteon", pad.outNote, velocity, 9, source);
  strike(index, hitTime);
}

/**
 * A key going down, from any source. The key is lit before the audio is
 * asked for: the first strike of a sitting has to wait for the audio to
 * start, and a key let go while it waited was lit *after* its own release —
 * and then stayed lit, with nothing left to put it out.
 */
async function noteOn(
  midi: number,
  velocity = 100,
  source: LogRow["source"] = "click",
  hitTime?: number,
) {
  activeNotes.value.set(midi, velocity);
  if (source !== "hardware") pushLog("noteon", midi, velocity, 0, source);
  await ensureAudio();
  if (settings.soundOutput === "internal") {
    audio.playNote(midi, undefined, Math.max(0.25, velocity / 127));
  }
  // The lane is the pitch in a piano lesson. In a pads lesson only a note no
  // pad answers to gets here, and it is a strike like any other: a wrong one,
  // on a lane of its own (`padLaneOf`), never the pad whose index it shares.
  strike(instrument.value === "pads" ? padLaneOf(midi) : midi, hitTime);
}

/**
 * Letting go of a key. `releaseTime` is the audio-clock moment it happened —
 * a hardware note-off carries its own midir timestamp, the same as a strike.
 *
 * The scorer is told even when the key was never lit, because the two can
 * disagree: `activeNotes` is cleared when the view changes, and a hold does
 * not care whether the keyboard is still drawing the key down.
 */
function noteOff(midi: number, releaseTime?: number) {
  // The same pitch→lane mapping the strike used, so a hold closes on the lane
  // it was opened on rather than on the raw pitch.
  release(instrument.value === "pads" ? padLaneOf(midi) : midi, releaseTime);
  activeNotes.value.delete(midi);
}

// -------------------------------------------------------------- MIDI bridge

/** Hardware input. Scoring uses `m.timestampMicros`, not handler time. */
function onMidiMessage(m: MidiMessage) {
  // The DAW port is logged whole, so the monitor shows what a controller sends
  // there while a DAW has it; only its drum pads go any further.
  const kind = m.kind === "other" ? otherKind(m.status) : m.kind;
  pushLog(kind, m.note, m.velocity, m.channel, m.port === "daw" ? "daw" : "hardware");
  if (!reachesTrainer(m)) return;

  // Calibrating: a strike is a tap against the click, not a note. Measured on
  // the *raw* time — feeding it the offset under test would only ever report
  // what was left over.
  if (calibration.active.value && m.kind === "noteon") {
    calibration.feed(rawHitTime(m.timestampMicros, m.port));
    return;
  }

  if (m.kind === "noteon") {
    const hitTime = hardwareHitTime(m.timestampMicros, m.port);
    const pad = noteToPad(m.note);
    // A note a pad answers to is that pad; everything else is pitched.
    if (pad !== null && instrument.value === "pads") {
      void triggerPad(pad, m.velocity, "hardware", hitTime);
    } else {
      void noteOn(m.note, m.velocity, "hardware", hitTime);
    }
    watchForEdgeGesture(m, hitTime);
    hardwareHeld.add(m.note);
  } else if (m.kind === "noteoff") {
    // Graded at the timestamp midir stamped it with, like a strike — a hold
    // measured at "whenever the handler ran" would inherit every delivery
    // hiccup between the controller and here.
    noteOff(m.note, hardwareHitTime(m.timestampMicros, m.port));
    edges.up(m.note, m.channel);
    hardwareHeld.delete(m.note);
  }
}

/**
 * Notes the device has down. A device that goes with keys held never sends
 * their note-offs (handoff 16d), so they are let go when it goes, as keys
 * of the computer's are when the window loses the keyboard: left alone they
 * stayed lit, and a hold stayed open in the scorer.
 */
const hardwareHeld = new Set<number>();
function releaseHardware() {
  for (const note of hardwareHeld) noteOff(note);
  hardwareHeld.clear();
}

// --------------------------------------------------- four-corner gesture

/**
 * The controller as a transport button: hold its two lowest and two highest
 * keys, or its four corner pads, and a run that is going stops — holding its
 * last frame — while one that is not starts from the top, count-in and all.
 * The Space bar's job, without taking your hands off the instrument.
 * `engine/edge-gesture.ts` is the rule for what counts, and `EdgeWatcher`
 * follows it through the sitting: what is held, what has been acted on, and
 * how wide the keyboard has shown itself to be.
 */
const edges = new EdgeWatcher();

function watchForEdgeGesture(m: MidiMessage, hitTime: number) {
  const g = edges.down(m.note, m.channel, hitTime, instrument.value === "pads");
  if (!g) return;
  if (g.kind === "refused") {
    // The notes arrived and looked like the corners, and nothing happened:
    // say why, beside the rows that show which notes they were.
    const why = g.span < g.keySpan
      ? `this keyboard's edge keys are ${g.keySpan} apart`
      : "which is no keyboard's width";
    pushNotice(`corners not taken · ${g.span} semitones across, ${why}`, "hardware");
    return;
  }
  // Said in the monitor whether or not it acts, so "nothing happened" can be
  // told apart from "it was never recognised" — the monitor is where the
  // notes that did arrive are shown anyway.
  pushLog("gesture", m.note, 0, m.channel, "hardware");
  // Where Space works, and nowhere else: the trainer, with no sheet over it.
  if (view.value !== "trainer" || importOpen.value) return;
  if (playing.value) {
    stop();
    forgetMarksSince(g.since);
  } else {
    void onPlay();
  }
}

const {
  ports,
  connectedIndex,
  connectedName,
  gone: midiGone,
  error: midiError,
  busy: midiBusy,
  refreshPorts,
  connect,
  disconnect,
  // A notice about the device itself wears the device's dot: the green ring
  // is the DAW port's, and `device gone` and `device back` wore it.
} = useMidi(onMidiMessage, (text, about) => pushNotice(text, about === "main" ? "hardware" : "daw"));

// A device opened, dropped or gone: nothing of the last one is still held —
// its note-offs will not come through a port that is closed — the new one's
// width starts from what its name says, and its timestamps count from a
// moment of their own.
watch(connectedName, (name) => {
  edges.reset(name);
  releaseHardware();
  forgetMidiClocks();
});

/**
 * Pick a device from the menu: open it and remember it by name, so the next
 * launch reopens it — `tauri dev` rebuilds leave the Tauri store alone, so
 * this survives every rebuild as well.
 */
async function pickDevice(i: number): Promise<void> {
  // By name: the list can change while the pick waits its turn, and the
  // device is opened wherever it then stands.
  const picked = ports.value[i];
  await connect(i);
  if (picked !== undefined && connectedName.value === picked) settings.midiDevice = picked;
}

/** Disconnect by hand, and stop reopening anything until a device is picked. */
async function dropDevice(): Promise<void> {
  await disconnect();
  settings.midiDevice = null;
}

/**
 * Reopen the remembered device, or on first run take the controller that is
 * plugged in (`portToOpen`). Runs once the settings are in and then every few
 * seconds while nothing is open, which is what catches a controller plugged
 * in after launch.
 *
 * With a device open it goes on looking, for one thing: whether the device
 * is still in the list (handoff 16d). Gone, it is waited for by name and
 * reopened the moment it is back, with nothing else opened in its place.
 * Not during a run: a scan asks the OS for its ports on the app's main
 * thread, which carries the notes in too, and a run is the one time a few
 * milliseconds there could be felt. The run keeps going if the device goes
 * (the computer keyboard still plays), and the first scan after it says so.
 */
let autoConnecting = false;
async function autoConnect(): Promise<void> {
  // Its own guard rather than `midiBusy`: the menu's scan on mount sets that,
  // and backing off for it made launch wait a whole scan interval.
  if (autoConnecting || !settings.hydrated) return;
  if (connectedIndex.value !== null) {
    if (playing.value) return;
    autoConnecting = true;
    try {
      await refreshPorts(true);
    } finally {
      autoConnecting = false;
    }
    return;
  }
  if (settings.midiDevice === null) return;
  autoConnecting = true;
  try {
    await refreshPorts(true);
    const i = portToOpen(ports.value, settings.midiDevice, midiGone.value || null);
    // `true`: only if nothing is open by its turn. A device picked from the
    // menu while this was scanning is the player's, and stays.
    if (i !== null && connectedIndex.value === null) await connect(i, true);
  } finally {
    autoConnecting = false;
  }
}
const DEVICE_SCAN_MS = 3000;
let deviceScan: ReturnType<typeof setInterval> | null = null;
watch(
  () => settings.hydrated,
  (ready) => {
    if (!ready || !isTauri() || deviceScan) return;
    void autoConnect();
    deviceScan = setInterval(() => void autoConnect(), DEVICE_SCAN_MS);
  },
  { immediate: true },
);

// ------------------------------------------------------- computer keyboard

const heldKeys = new Set<string>();

/**
 * Whether a Space keystroke is the transport's to take. Anything already
 * focused that does something with Space keeps it: a text field, a button
 * (Space activates it), and the tempo readout (Space opens it for typing).
 * Otherwise Space belongs to the transport, the way it does in a DAW.
 */
function spaceIsTransport(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  if (!el) return true;
  if (el.isContentEditable) return false;
  if (["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(el.tagName)) return false;
  return el.getAttribute("role") !== "slider";
}

/**
 * Whether a keystroke is being typed into a field — one that takes text, or a
 * list that jumps to an option by its first letter.
 *
 * The computer keyboard is a piano here — `a` through `l` on the home row,
 * the black keys above — and that mapping listens on the whole window. A text
 * field has to win: a name has letters in it, and a letter the piano claims is
 * swallowed by its `preventDefault` and plays a note instead of landing in the
 * field. That is how the song-name box came to accept Backspace, which is no
 * note, and almost nothing else — and the import dialog's name field had the
 * same fault, unnoticed, because its default name is usually kept.
 */
function typingInto(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable || el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
  if (el.tagName !== "INPUT") return false;
  const type = (el as HTMLInputElement).type;
  return !["button", "checkbox", "radio", "range", "submit", "reset", "file"].includes(type);
}

function onKeyDown(e: KeyboardEvent) {
  // Escape closes whichever menu is open, then stops the run.
  if (e.key === "Escape" && chordMenu.value) {
    chordMenu.value = null;
    return;
  }
  if (e.key === "Escape" && openMenu.value) {
    openMenu.value = null;
    return;
  }
  if (e.key === "Escape" && playing.value) {
    stop();
    return;
  }
  // In a song, with nothing playing, Escape is the bar's ✕ (14b) — once
  // LISTEN and NOTE BY NOTE, the innermost things on the steps screen, are
  // put away. Not while the import sheet is up: it has its own.
  if (e.key === "Escape" && view.value === "trainer" && song.value && !importOpen.value) {
    if (listening.value) setListening(false);
    else if (noteByNote.value) setNoteByNote(false);
    else back();
    return;
  }
  // Up and down the column of steps — unless something focused uses the
  // arrows itself (the tempo readout steps the tempo with them).
  if (
    (e.key === "ArrowUp" || e.key === "ArrowDown") &&
    stepsShown.value &&
    !e.defaultPrevented &&
    !e.metaKey &&
    !e.ctrlKey &&
    !e.altKey &&
    !openMenu.value &&
    !importOpen.value &&
    !typingInto(e)
  ) {
    e.preventDefault();
    stepBy(e.key === "ArrowUp" ? -1 : 1);
    return;
  }
  // Space starts and stops the run. Held down it must still swallow the key,
  // or the page scrolls under the lane — but it only toggles on the first
  // press. Not while the import sheet is up: it owns the screen.
  if (
    e.key === " " &&
    !e.metaKey &&
    !e.ctrlKey &&
    !e.altKey &&
    view.value === "trainer" &&
    !importOpen.value &&
    spaceIsTransport(e)
  ) {
    e.preventDefault();
    if (!e.repeat) {
      if (playing.value) stop();
      else void onPlay();
    }
    return;
  }

  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
  // A field taking text keeps its keys; the piano only plays when nothing is.
  if (typingInto(e)) return;
  const key = e.key.toLowerCase();
  if (heldKeys.has(key)) return;

  if (instrument.value === "pads") {
    const pad = PAD_KEY_MAP[key];
    if (pad !== undefined) {
      e.preventDefault();
      heldKeys.add(key);
      void triggerPad(pad, 110, "keyboard");
    }
  } else {
    const midiNote = PIANO_KEY_MAP[key];
    if (midiNote !== undefined) {
      e.preventDefault();
      heldKeys.add(key);
      void noteOn(midiNote, 100, "keyboard");
    }
  }
}

function onKeyUp(e: KeyboardEvent) {
  const key = e.key.toLowerCase();
  // Only a key that played something has anything to release — a letter typed
  // into a field never did.
  if (!heldKeys.delete(key)) return;
  const midiNote = PIANO_KEY_MAP[key];
  if (instrument.value === "piano" && midiNote !== undefined) noteOff(midiNote);
}

/**
 * The window lost the keyboard with keys still down — cmd-tab away with a
 * note held. Their key-ups go to whatever has the keyboard now and never
 * arrive here, so each is let go as it would have been: left alone, the note
 * stayed lit and the key's next press was taken for a repeat and swallowed.
 */
function onWindowBlur() {
  for (const key of heldKeys) {
    const midiNote = PIANO_KEY_MAP[key];
    if (instrument.value === "piano" && midiNote !== undefined) noteOff(midiNote);
  }
  heldKeys.clear();
}

// ------------------------------------------------------------------- theme
/**
 * The key the trainer is reading in. The list the chip offers is `KeyMenu`,
 * shared with the piano cards in edit mode.
 *
 * "Auto" is first and is the resting state: the key is read off the lesson's
 * own notes, which is right nearly always. The override exists because a clip
 * that uses only part of a scale honestly derives a smaller signature, and
 * only the player knows what it is really in (handoff 11 §1.5).
 *
 * Majors only. A signature names a major and its relative minor equally, and
 * which of the two a lesson is in is a teaching decision the frames do not
 * make — handoff 11 leaves it open.
 */
const keyLabel = computed(() => keyName(keyFifths.value));
/**
 * Notes named by letter whatever the pair says: on a page, where degrees are
 * drawn (turn 12f) and not yet agreed, and on a song's step written out to
 * learn, which is engraved as a page's lines are.
 */
const lettersOnly = computed(() => pageOn.value || (learnShown.value && notationOn.value));
/** What the NOTE | DEGREE pair shows as chosen. */
const noteLabelShown = computed(() => (lettersOnly.value ? "note" : settings.noteLabel));
/**
 * The three states, and the icon each one samples (handoff 12 §2).
 *
 * Read the three bars as three notes on the staff, left to right as the eye
 * sees them: the playhead sits a third along (`PLAYHEAD_FRAC`), so the left
 * bar is a note already played and the right two are still coming. That makes
 * `results` literally one bar in three — the coloured third is the part of the
 * staff behind the playhead.
 *
 * `all` keeps the handoff's own icon. Only the middle state's meaning changed,
 * so only its sample does.
 *
 * Class names rather than literals, so the values live with the rest of the
 * chrome in `styles.css`.
 */
const COLOUR_MODES = [
  {
    id: "all" as const,
    label: "All colours",
    tip: "Pitch hues and timing colours",
    bars: ["s-perfect", "s-great", "s-early"],
  },
  {
    id: "results" as const,
    label: "Results only",
    tip: "Plain notes ahead of the playhead; timing colours once played",
    bars: ["s-perfect", "s-off", "s-off"],
  },
  {
    id: "mono" as const,
    label: "Mono",
    tip: "Plain notation, no colour",
    bars: ["s-off", "s-off", "s-off"],
  },
];

function pickKey(fifths: number | null) {
  settings.keyOverride = fifths;
  openMenu.value = null;
}

/**
 * The VIEW chip's menu (turn 13, 13a): the three views, and how notation is
 * spaced. The short hint beside each row is the design's.
 */
const VIEWS: { id: LaneMode; label: string; hint: string }[] = [
  { id: "roll", label: "ROLL", hint: "notes fall" },
  { id: "sheet", label: "SHEET", hint: "staff scrolls" },
  { id: "page", label: "PAGE", hint: "pages turn" },
];
const SPACINGS: { id: Spacing; label: string; hint: string }[] = [
  { id: "time", label: "BY TIME", hint: "even beats" },
  { id: "printed", label: "AS PRINTED", hint: "like paper" },
];

/**
 * The spacing the menu shows as chosen, and whether a row can be picked.
 * A roll is time and has nothing to print, so both rows are greyed there, as
 * the design draws them. The sheet is spaced by time until it can be printed
 * too — the page went first, on the user's word — so there only `AS PRINTED`
 * is greyed, and its hint says why.
 */
const spacingShown = computed<Spacing>(() => (pageOn.value ? settings.pageSpacing : "time"));
function spacingOffered(id: Spacing): boolean {
  if (pageOn.value) return true;
  return settings.laneMode === "sheet" && id === "time";
}
function spacingHint(s: { id: Spacing; hint: string }): string {
  return settings.laneMode === "sheet" && s.id === "printed" ? "page only" : s.hint;
}

function pickView(id: LaneMode) {
  settings.laneMode = id;
  openMenu.value = null;
}

function pickSpacing(id: Spacing) {
  if (pageOn.value) settings.pageSpacing = id;
  openMenu.value = null;
}

// The palette lives in CSS custom properties keyed off `data-theme` on <html>;
// the canvas renderers get the same values as data via `engine/theme.ts`.
watch(
  () => settings.theme,
  (t) => {
    document.documentElement.dataset.theme = t;
  },
  { immediate: true },
);

// ------------------------------------------------------------------ mounted

onMounted(() => {
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onWindowBlur);
  document.addEventListener("pointerdown", onPadMenuPointer);
  void refreshPorts();
  void probeLink();
});

onUnmounted(() => {
  window.removeEventListener("keydown", onKeyDown);
  window.removeEventListener("keyup", onKeyUp);
  window.removeEventListener("blur", onWindowBlur);
  document.removeEventListener("pointerdown", onPadMenuPointer);
  if (deviceScan) clearInterval(deviceScan);
});

// -------------------------------------------------------------------- misc

const padLayouts: Array<{ id: PadLayout; label: string; hint: string }> = [
  { id: "4x4", label: "4×4", hint: "MPC-style grid" },
  { id: "2x8", label: "2×8", hint: "Launchkey, two rows" },
];

/**
 * Only one bar menu is ever open — they overlap each other and the lane, and
 * two open at once reads as a mistake. The bar lifts above the stage while
 * any of them is showing so the panel isn't clipped by the lane canvas.
 */
type BarMenu = "pad" | "device" | "volume" | "key" | "view" | null;
const openMenu = ref<BarMenu>(null);
const padMenuOpen = computed(() => openMenu.value === "pad");
const volMenuOpen = computed(() => openMenu.value === "volume");
const padMenuRoot = ref<HTMLElement | null>(null);
const volMenuRoot = ref<HTMLElement | null>(null);
const keyMenuRoot = ref<HTMLElement | null>(null);
const viewMenuRoot = ref<HTMLElement | null>(null);

function toggleMenu(which: Exclude<BarMenu, null>) {
  openMenu.value = openMenu.value === which ? null : which;
}

/**
 * Changing screen closes whatever was open.
 *
 * Half the bar's menus belong to one screen only, so a menu can lose the
 * control it hangs off while `openMenu` still names it — and the flag is read
 * for more than the panel: the bar lifts above the stage and every tooltip is
 * suppressed while it is set. Left standing, opening a lesson from the device
 * menu would kill the trainer's tooltips and re-open the menu on the way back.
 */
watch(view, () => {
  openMenu.value = null;
  chordMenu.value = null;
});

function togglePadMenu() {
  toggleMenu("pad");
  // Opening the layout menu implies you're working with the pads.
  if (padMenuOpen.value && instrument.value !== "pads") setMode("pads");
}

function pickPadLayout(id: PadLayout) {
  settings.padLayout = id;
  openMenu.value = null;
}

function onPadMenuPointer(e: PointerEvent) {
  const t = e.target as Node;
  // The canvas handler has already set a new one by the time this runs, so
  // only a click landing outside the panel closes it.
  if (chordMenu.value && !(t instanceof Element && t.closest(".chord-menu"))
      && !(t instanceof Element && t.closest("canvas.lane-canvas"))) {
    chordMenu.value = null;
  }
  if (padMenuOpen.value && padMenuRoot.value && !padMenuRoot.value.contains(t)) openMenu.value = null;
  if (volMenuOpen.value && volMenuRoot.value && !volMenuRoot.value.contains(t)) openMenu.value = null;
  if (openMenu.value === "key" && keyMenuRoot.value && !keyMenuRoot.value.contains(t)) {
    openMenu.value = null;
  }
  if (openMenu.value === "view" && viewMenuRoot.value && !viewMenuRoot.value.contains(t)) {
    openMenu.value = null;
  }
}

/**
 * The view follows the *lesson's* instrument, so switching instrument is
 * choosing a lesson: the first one of that instrument.
 */
function setMode(m: InstrumentType) {
  if (instrument.value === m) return;
  const idx = lessons.lessons.findIndex((l) => l.instrument === m);
  if (idx >= 0) lessons.selectIndex(idx);
}

// Nothing stays lit across a change of instrument: a key held on one means
// nothing on the other.
watch(instrument, () => {
  activeNotes.value.clear();
});

/**
 * The three faders, in the order they appear in the popover: what you play,
 * the part playing along with you, then the click.
 */
const MIXER: ReadonlyArray<{ bus: Bus; key: "volNotes" | "volGuide" | "volMetronome"; label: string }> = [
  { bus: "notes", key: "volNotes", label: "YOUR NOTES" },
  { bus: "guide", key: "volGuide", label: "GUIDE NOTES" },
  { bus: "metronome", key: "volMetronome", label: "METRONOME" },
];

function setBusVolume(row: (typeof MIXER)[number], e: Event) {
  settings[row.key] = Number((e.target as HTMLInputElement).value) / 100;
}

/** The icon reads the loudest fader, and shows muted only when all are down. */
const loudestBus = computed(() =>
  Math.max(...MIXER.map(({ key }) => settings[key])),
);

// Push the stored levels into the engine — before `init` they are held and
// applied when the context opens, so hydration order does not matter. A fader
// only sets its setting; this is what tells the engine, for a level moved by
// hand and one read back from the store alike.
for (const { key, bus } of MIXER) {
  watch(
    () => settings[key],
    (volume) => audio.setBusVolume(bus, volume),
    { immediate: true },
  );
}
</script>

<template>
  <div class="app">
    <!-- ===================== transport (window titlebar) =====================
         34px, every control 20px tall. Also the macOS titlebar: the 84px left
         inset clears the traffic lights.

         `data-tauri-drag-region="deep"` makes the whole subtree draggable, and
         Tauri's shim walks up from whatever was clicked and stops at the first
         interactive element — a button, an input, anything with a tabindex or
         an interactive role — so every control here opts out on its own. The
         bare attribute would only catch direct hits on the header itself,
         which at this density is the gaps and the left inset and nothing else:
         with every control showing, the spacers collapse to zero and there
         is effectively nowhere left to grab.

         Dropdowns hang off the bar in the DOM, so they carry ="false" to stop
         a drag starting on their non-button chrome.

         One row, every control, at any width the window can be: `minWidth`
         in `tauri.conf.json` is the narrowest at which they all fit. -->
    <header
      class="bar"
      :class="[view, { 'menu-open': openMenu !== null }]"
      data-tauri-drag-region="deep"
    >
      <template v-if="view === 'trainer'">
        <!-- Back one level: from a song's run to its steps, from the steps to
             the lessons (turn 14, 14b). -->
        <button class="ico" :data-tip="backLabel" :aria-label="backLabel" @click="back">
          ✕
        </button>

        <button
          class="transport"
          :class="playing ? 'is-stop' : 'is-start'"
          @click="playing ? stop() : onPlay()"
        >
          <i class="tglyph" :class="playing ? 'sq' : 'tri'" aria-hidden="true" />
          <span>{{ playing ? "STOP" : "START" }}</span>
        </button>

        <i class="divider" />

        <!-- Drag up/down to scrub the tempo, click to type one, arrows step. -->
        <div
          class="field tempo"
          :class="{ editing: tempoEditing }"
          role="slider"
          tabindex="0"
          :aria-valuenow="bpmLabel"
          :aria-valuemin="TEMPO_MIN"
          :aria-valuemax="TEMPO_MAX"
          aria-label="Tempo"
          :data-tip="`Tempo — ${bpmLabel} BPM. Click to type, drag to scrub.`"
          @pointerdown="onTempoDragStart"
          @keydown="onTempoKey"
        >
          <input
            v-if="tempoEditing"
            ref="tempoInput"
            v-model="tempoDraft"
            class="num tempo-val tempo-input"
            type="text"
            inputmode="decimal"
            aria-label="Tempo in BPM"
            @keydown.enter.prevent.stop="commitTempoEdit"
            @keydown.esc.prevent.stop="cancelTempoEdit"
            @blur="commitTempoEdit"
          />
          <span v-else class="num tempo-val">{{ bpmLabel.toFixed(1) }}</span>
          <span class="unit">BPM</span>
        </div>

      </template>

      <!-- Drill a passage. Pressing it plants an eight-bar region at the
           playhead — where you are when you press it is where it starts —
           and the mini strip is where it is then moved and resized. Its
           on-state is the amber the home screen rings a chosen card with,
           which is the same colour the region is edged in. -->
      <!-- Not on a song's steps screen, where there is no strip to drag it
           on and no run to loop: start the step, and it is there. -->
      <button
        v-if="view === 'trainer'"
        class="seg-i solo loop"
        :class="{ on: loopOn }"
        :aria-pressed="loopOn"
        :disabled="stepsShown"
        :data-tip="stepsShown
          ? 'Loop a stretch of the run, once the step is started'
          : 'Loop a stretch of the run to practise it — drag it on the strip above'"
        @click="setLoop(!loopOn)"
      >
        LOOP
      </button>

      <!-- Degrees are a statement about a scale, so both of these are piano
           only, and neither means anything without the other: the key names
           what 1 is, and without it a digit says nothing (handoff 11 §1.5). -->
      <template v-if="view === 'trainer' && sheetAvailable">
        <span ref="keyMenuRoot" class="seg-wrap keychip-wrap">
          <button
            class="field keychip"
            :class="{ open: openMenu === 'key' }"
            :aria-expanded="openMenu === 'key'"
            :data-tip="settings.keyOverride === null
              ? 'Key, read from the lesson\u2019s own notes'
              : 'Key, set by hand'"
            aria-label="Key"
            @click="toggleMenu('key')"
          >
            <i class="k">KEY</i>
            <b>{{ keyLabel }}</b>
            <i class="caret">{{ openMenu === "key" ? "\u25b4" : "\u25be" }}</i>
          </button>
          <KeyMenu
            v-if="openMenu === 'key'"
            :value="settings.keyOverride"
            :auto="autoKey"
            @pick="pickKey"
          />
        </span>

        <!-- `DEGREE` in full, not `DEG` (handoff 12 §5): it was the one
             control in the bar whose meaning was not self-evident.
             A page names notes by letter only, for now: degrees on a page
             are drawn (turn 12f) and wait to be agreed, so DEGREE is off
             there and the setting is kept for the other views. -->
        <div class="seg" role="group" aria-label="Note naming">
          <button
            class="seg-i"
            :class="{ on: noteLabelShown === 'note' }"
            :aria-pressed="noteLabelShown === 'note'"
            data-tip="Name notes by letter"
            @click="settings.noteLabel = 'note'"
          >
            NOTE
          </button>
          <button
            class="seg-i"
            :class="{ on: noteLabelShown === 'degree' }"
            :aria-pressed="noteLabelShown === 'degree'"
            :disabled="lettersOnly"
            :data-tip="pageOn
              ? 'Degrees are not on pages yet'
              : lettersOnly
                ? 'Degrees are not on the step written out yet'
                : 'Name notes by their degree in the key'"
            @click="settings.noteLabel = 'degree'"
          >
            DEGREE
          </button>
        </div>
      </template>

      <!-- One slot, two pairs. Sheet has no direction to choose — notation has
           no falling form — so rather than sit there dead the slot spends
           itself on the choice sheet *does* have: hues or plain ink. Same
           `.seg`, same two 20px icon buttons, so the bar's width does not
           move and the window floor is untouched. -->
      <div
        v-if="view === 'trainer' && !notationOn"
        class="seg"
        role="group"
        aria-label="Note direction"
      >
        <button
          class="seg-i icon"
          :class="{ on: settings.laneOrientation === 'vertical' }"
          :aria-pressed="settings.laneOrientation === 'vertical'"
          data-tip="Notes fall top to bottom"
          aria-label="Falling notes"
          @click="settings.laneOrientation = 'vertical'"
        >
          ↓
        </button>
        <button
          class="seg-i icon"
          :class="{ on: settings.laneOrientation === 'horizontal' }"
          :aria-pressed="settings.laneOrientation === 'horizontal'"
          data-tip="Notes scroll right to left"
          aria-label="Scrolling notes"
          @click="settings.laneOrientation = 'horizontal'"
        >
          →
        </button>
      </div>

      <!-- Colour is not a binary (handoff 12 §1). The staff paints two
           systems — the instrument hues before the playhead, the timing
           colours after — and a player reading music may want to silence
           them independently. Three cells on the arrow pair's own geometry,
           each a miniature of the palette its state produces, so the icon is
           a sample rather than an abstraction. -->
      <div v-if="view === 'trainer' && notationOn" class="seg colours" role="group" aria-label="Note colour">
        <button
          v-for="m in COLOUR_MODES"
          :key="m.id"
          class="seg-i swatch"
          :class="{ on: settings.colourMode === m.id }"
          :aria-pressed="settings.colourMode === m.id"
          :aria-label="m.label"
          :data-tip="m.tip"
          @click="settings.colourMode = m.id"
        >
          <span class="bars">
            <i v-for="(c, ci) in m.bars" :key="ci" :class="c" />
          </span>
        </button>
      </div>

      <!-- Roll, sheet or pages, and how notation is spaced: one chip and its
           menu (turn 13, 13a), where ROLL | SHEET | PAGE stood. Spacing as
           printed is a way to space the sheet and the page, not a fourth
           view, so it is a group in the menu rather than a segment. The chip
           reads VIEW and nothing else, on the user's word: what is on the
           stage already says which view it is. Piano only: a treble staff
           read by pitch, with a keyboard under it, says nothing about a drum
           pad — so for a pads lesson the chip is simply not there. -->
      <span
        v-if="view === 'trainer' && sheetAvailable"
        ref="viewMenuRoot"
        class="seg-wrap keychip-wrap"
      >
        <button
          class="field keychip viewchip"
          :class="{ open: openMenu === 'view' }"
          :aria-expanded="openMenu === 'view'"
          aria-haspopup="menu"
          aria-label="View"
          data-tip="Roll, sheet or pages, and how notation is spaced"
          @click="toggleMenu('view')"
        >
          <b>VIEW</b>
          <i class="caret">{{ openMenu === "view" ? "\u25b4" : "\u25be" }}</i>
        </button>
        <div v-if="openMenu === 'view'" class="menu view-menu" role="menu" data-tauri-drag-region="false">
          <div class="menu-head">VIEW</div>
          <button
            v-for="v in VIEWS"
            :key="v.id"
            class="menu-row"
            :class="{ on: settings.laneMode === v.id }"
            role="menuitemradio"
            :aria-checked="settings.laneMode === v.id"
            @click="pickView(v.id)"
          >
            {{ v.label }}<i>{{ v.hint }}</i>
          </button>
          <div class="menu-head rule">SPACING</div>
          <button
            v-for="sp in SPACINGS"
            :key="sp.id"
            class="menu-row"
            :class="{ on: spacingShown === sp.id }"
            role="menuitemradio"
            :aria-checked="spacingShown === sp.id"
            :disabled="!spacingOffered(sp.id)"
            @click="pickSpacing(sp.id)"
          >
            {{ sp.label }}<i>{{ spacingHint(sp) }}</i>
          </button>
        </div>
      </span>

      <span v-if="view === 'home'" class="wordmark">MELODABLE</span>

      <div class="spacer" />
      <!-- A one-hand step says which hand: the lane greys the other, and the
           title is where the bar names what is being played. An exercise for
           one hand already says so in its name ("Cm left hand"). -->
      <span v-if="view === 'trainer'" class="title">{{
        hand === "BOTH" || lesson.hand ? lesson.name : `${lesson.name} · ${HAND_TITLE[hand]}`
      }}</span>
      <div class="spacer" />

      <span v-if="view === 'home'" class="count num">
        {{ cardCount }}<i>LESSONS</i>
      </span>

      <!-- Home only: edit mode — names, descriptions, tempo, key, and
           deleting an imported clip. Nothing of it is drawn on home until
           this is on. A pencil in the icons' own terms (16-unit box, 1.5
           stroke, round ends); it is ours, not from a handoff. -->
      <button
        v-if="view === 'home'"
        class="ico"
        :class="{ on: editing }"
        :aria-pressed="editing"
        aria-label="Edit lessons"
        data-tip="Edit lessons: names, descriptions, tempo and key, or delete an imported clip"
        @click="editing = !editing"
      >
        <svg
          viewBox="0 0 16 16"
          width="11"
          height="11"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M10.7 2.3 13.7 5.3 5.4 13.6H2.4V10.6Z" />
          <path d="M9 4 12 7" />
        </svg>
      </button>

      <span v-if="view === 'trainer'" class="scores">
        <span class="score" :data-tip="runComplete ? 'Accuracy for the last run' : 'Accuracy so far'">
          <i class="k">ACC</i>
          <b class="num v-acc" :class="{ idle: !playing && !runComplete }">
            {{ playing || runComplete ? accuracy : "—" }}
          </b>
        </span>
        <span class="score" :data-tip="runComplete ? 'Combo the last run ended on' : 'Current combo'">
          <i class="k">CMB</i>
          <b class="num v-cmb" :class="{ idle: !playing && !runComplete }">
            {{ playing || runComplete ? combo : "—" }}
          </b>
        </span>
        <span class="score best" :data-tip="runComplete ? 'Longest combo of the last run' : 'Longest combo of this run'">
          <i class="k">BEST</i>
          <b class="num v-best">{{ bestCombo }}</b>
        </span>
      </span>

      <i class="divider" />

      <!-- Which instrument you practise is a decision made before a run, not
           during one, so it lives on the home bar rather than the trainer's.
           The trainer's freed width goes to the loop-overview strip. -->
      <div v-if="view === 'home'" class="seg" role="group" aria-label="Instrument">
        <span ref="padMenuRoot" class="seg-wrap">
          <button
            class="seg-i"
            :class="{ on: instrument === 'pads' }"
            :aria-pressed="instrument === 'pads'"
            @click="instrument === 'pads' ? togglePadMenu() : setMode('pads')"
          >
            PADS <i class="caret">{{ padMenuOpen ? "▴" : "▾" }}</i>
          </button>

          <div v-if="padMenuOpen" class="menu" role="menu" data-tauri-drag-region="false">
            <div class="menu-head">PAD LAYOUT</div>
            <button
              v-for="opt in padLayouts"
              :key="opt.id"
              class="menu-row"
              :class="{ on: settings.padLayout === opt.id }"
              role="menuitemradio"
              :aria-checked="settings.padLayout === opt.id"
              @click="pickPadLayout(opt.id)"
            >
              <i class="tick">{{ settings.padLayout === opt.id ? "●" : "" }}</i>
              <span>
                <b>{{ opt.label }}</b>
                <em>{{ opt.hint }}</em>
              </span>
            </button>
          </div>
        </span>

        <button
          class="seg-i"
          :class="{ on: instrument === 'piano' }"
          :aria-pressed="instrument === 'piano'"
          @click="setMode('piano')"
        >
          PIANO
        </button>
      </div>

      <!-- Ableton Link sits with the external-gear group — it and the device
           chip are both "what is plugged in" — and is home-only: joining a
           session is a decision made before a run, like choosing the device.
           It stays joined once you start; there is simply no toggle mid-run.

           Handoff 08 §3, path data verbatim, and it supersedes the diagonal
           chain that was here. That one was rejected at true size rather than
           on the drawing board: its hook gaps close up at 20px and the mark
           turns to mush. This is two capsule halves meeting at a seam, and
           the seam is drawn rather than implied — that stroke is what says
           *linked* instead of *two pills*. -->
      <button
        v-if="linkAvailable && view === 'home'"
        ref="linkButton"
        class="ico link"
        :class="{ on: linkOn, [`link-${linkStatus}`]: true }"
        :aria-pressed="linkOn"
        aria-label="Ableton Link"
        :aria-description="linkStatus === 'alone' || linkStatus === 'refused' ? linkTipText : undefined"
        :data-tip="linkTipText"
        @click="toggleLink"
      >
        <svg
          viewBox="0 0 16 16"
          width="10"
          height="10"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M7 5.2H4.3a2.8 2.8 0 0 0 0 5.6H7" />
          <path d="M9 5.2h2.7a2.8 2.8 0 0 1 0 5.6H9" />
          <path d="M5.6 8h4.8" />
        </svg>
        <!-- The peer count, and in its place "!" for a join that was refused
             (16b). Amber, the bar's chrome accent, where something wants a
             look: refused, or on with nobody else there past the wait. -->
        <i v-if="linkOn" class="peerbadge num">{{ linkPeers }}</i>
        <i v-else-if="linkStatus === 'refused'" class="peerbadge num" aria-hidden="true">!</i>
      </button>

      <!-- Home-only, with the instrument switch, Link and import: what is
           plugged in is a decision made before a run, not during one. The
           chip has always been a pre-run control by that argument — the Link
           toggle beside it says so — and was simply the last one still drawn
           in both bars. The connection itself is untouched: it lives in Tauri
           state (invariant 5) and the port stays open across the switch. Its
           LED moves with it, so the trainer no longer reports whether a
           device is connected; a run you can hear is the same fact, and the
           bar is the one place tight for width. -->
      <DeviceMenu
        v-if="view === 'home'"
        :open="openMenu === 'device'"
        :ports="ports"
        :connected-index="connectedIndex"
        :connected-name="connectedName"
        :gone="midiGone"
        :busy="midiBusy"
        :error="midiError"
        @refresh="refreshPorts()"
        @connect="(i: number) => pickDevice(i)"
        @disconnect="dropDevice()"
        @toggle="toggleMenu('device')"
        @close="openMenu = null"
      />

      <div v-if="view === 'trainer'" class="seg" role="group" aria-label="Instrument sound source">
        <button
          class="seg-i"
          :class="{ on: settings.soundOutput === 'internal' }"
          :aria-pressed="settings.soundOutput === 'internal'"
          data-tip="Melodable's built-in synth plays your hits"
          @click="settings.soundOutput = 'internal'"
        >
          SYNTH
        </button>
        <button
          class="seg-i"
          :class="{ on: settings.soundOutput === 'external' }"
          :aria-pressed="settings.soundOutput === 'external'"
          data-tip="Silent: your DAW (Ableton) makes the sound while Melodable tracks timing"
          @click="settings.soundOutput = 'external'"
        >
          DAW
        </button>
      </div>

      <span ref="volMenuRoot" class="volwrap">
        <button
          class="ico"
          :class="{ on: volMenuOpen }"
          data-tip="Mixer — your notes, the guide part and the click"
          aria-label="Mixer"
          :aria-expanded="volMenuOpen"
          @click="toggleMenu('volume')"
        >
          <!-- Handoff 08 §1, path data verbatim. The two arcs are true circular
               arcs on one shared centre (7.58, 8) at radii 2.7 and 5.6 — that
               concentricity is the whole read, sound leaving a point, and it is
               why they must not be rebuilt from `border-radius`, which gives
               half-ellipses with square ends.

               The arcs still come and go with the level, and the cross still
               replaces them at silence: that is state the design's static mark
               does not cover, and losing it would cost the only indication that
               everything is muted. Its geometry is ours — see handoff 09. -->
          <svg
            viewBox="0 0 16 16"
            width="13"
            height="13"
            fill="none"
            stroke="currentColor"
            stroke-width="1.3"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M1.6 6.2h2.1L7 3.4v9.2L3.7 9.8H1.6z" fill="currentColor" />
            <path v-if="loudestBus > 0" d="M9.5 6.1a2.7 2.7 0 0 1 0 3.8" />
            <path v-if="loudestBus > 0.5" d="M11.7 4.2a5.6 5.6 0 0 1 0 7.6" />
            <path v-if="loudestBus === 0" d="M9.8 6.2 13.4 9.8M13.4 6.2 9.8 9.8" />
          </svg>
        </button>

        <div v-if="volMenuOpen" class="menu vol-menu" data-tauri-drag-region="false">
          <div v-for="row in MIXER" :key="row.bus" class="vol-row">
            <div class="menu-head">
              {{ row.label }}
              <b class="num">{{ Math.round(settings[row.key] * 100) }}</b>
            </div>
            <input
              type="range"
              min="0"
              max="100"
              :aria-label="row.label"
              :value="Math.round(settings[row.key] * 100)"
              @input="setBusVolume(row, $event)"
            />
          </div>
        </div>
      </span>

      <!-- Home only: calibration is a decision about the rig, made before a
           run rather than during one. A metronome-and-stopwatch mark, the
           needle sitting off centre because an offset is what it measures. -->
      <button
        v-if="view === 'home'"
        class="ico"
        :class="{ on: settings.latencyMs !== 0 }"
        data-tip="Calibrate timing for your controller and audio"
        aria-label="Calibrate timing"
        @click="openCalibration"
      >
        <svg
          viewBox="0 0 16 16"
          width="11"
          height="11"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M8 14.1a5.7 5.7 0 1 0 0-11.4 5.7 5.7 0 0 0 0 11.4Z" />
          <path d="M8 8.4 10.7 5.7" />
          <path d="M8 2.7V1.5" />
        </svg>
      </button>

      <!-- Home only: importing a clip adds a lesson to the library, which is
           a thing you do while choosing one, not mid-run. `data-tip` is a
           tooltip, not a name, so a glyph-only button still needs its own
           `aria-label` now that `title` is gone.

           Handoff 08 §2, path data verbatim. This was the `⇪` character, and
           a character is at the mercy of whichever font in the stack happens
           to carry it — which is exactly why it drifted from the drawing. The
           arrow deliberately stops short of the tray (10.2 against 11.1): the
           0.9 gap is what makes it read as motion rather than one glued
           shape, so do not close it up. -->
      <button
        v-if="view === 'home'"
        class="ico"
        data-tip="Import a MIDI clip from Ableton"
        aria-label="Import a MIDI clip"
        @click="openImport"
      >
        <svg
          viewBox="0 0 16 16"
          width="11"
          height="11"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M8 10.2V2.4" />
          <path d="M4.9 5.5 8 2.4l3.1 3.1" />
          <path d="M2.6 11.1v1.6a.9.9 0 0 0 .9.9h9a.9.9 0 0 0 .9-.9v-1.6" />
        </svg>
      </button>
      <input
        ref="fileInput"
        type="file"
        accept=".mid,.midi,audio/midi"
        hidden
        @change="onImportFile"
      />

      <i v-if="view === 'home'" class="divider" />

      <!-- Theme is not a run control, and it is already here on home — the
           same argument that moved import and the instrument switch (handoff
           11 §3.1). Dropping it from the trainer bar is a dedup, not a loss. -->
      <div v-if="view === 'home'" class="seg" role="group" aria-label="Theme">
        <button
          class="seg-i icon"
          :class="{ on: settings.theme === 'dark' }"
          :aria-pressed="settings.theme === 'dark'"
          data-tip="Dark theme"
          aria-label="Dark theme"
          @click="settings.theme = 'dark'"
        >
          ◐
        </button>
        <button
          class="seg-i icon"
          :class="{ on: settings.theme === 'light' }"
          :aria-pressed="settings.theme === 'light'"
          data-tip="Light theme"
          aria-label="Light theme"
          @click="settings.theme = 'light'"
        >
          ☀
        </button>
      </div>

      <button
        class="ico mon"
        :class="{ on: settings.monitorOpen }"
        :aria-pressed="settings.monitorOpen"
        data-tip="Show or hide the MIDI monitor"
        aria-label="Toggle MIDI monitor"
        @click="settings.monitorOpen = !settings.monitorOpen"
      >
        ▤
      </button>
    </header>

    <!-- ============================= body ============================= -->
    <main class="body" :style="{ gridTemplateColumns: bodyColumns }">
      <HomeScreen
        v-if="view === 'home'"
        :lessons="lessons.lessons"
        :current-index="lessons.currentIndex"
        :courses="courses.courses"
        :complete="songsComplete"
        :editing="editing"
        :auto-key-of="lessons.autoKeyOf"
        @open="openLesson"
        @open-song="openSong"
        @edit-lesson="lessons.editLesson"
        @edit-song="editSong"
        @delete="deleteLesson"
        @done="editing = false"
        @import="openImport"
      />

      <section v-else class="stage">
        <!-- The strip is the run's map; the steps screen has no run on it. -->
        <canvas
          v-show="!stepsShown"
          ref="overviewCanvas"
          class="overview"
          :class="{ loopable: loopOn, [`grab-${loopCursor}`]: loopOn && loopCursor !== null }"
          @pointerdown="onStripDown"
          @pointermove="onStripMove"
          @pointerup="onStripUp"
          @pointercancel="onStripUp"
          @pointerleave="onStripHoverOut"
        />

        <template v-if="!isPiano">
          <div class="lane-wrap">
            <canvas ref="laneCanvas" class="lane-canvas" @pointerdown="onLanePointer" />
            <div v-if="toast" class="toast">{{ toast }}</div>
          </div>
        </template>

        <!-- The keyboard rotates to the left edge when notes scroll sideways,
             so every semitone row still lines up with its own key. -->
        <!-- Pages have no keyboard: they are read like a part on a stand,
             and the desk takes the whole stage (turn 12). -->
        <!-- A step written out to learn keeps the keyboard under it in PAGE
             as well: it is there to be played. -->
        <div
          v-else
          class="piano-stage"
          :class="pageStage ? 'horizontal sheet page' : notationOn ? 'horizontal sheet' : settings.laneOrientation"
        >
          <div class="lane-box" :class="{ learn: learnShown }">
            <canvas
              ref="laneCanvas"
              class="lane-canvas piano-canvas"
              @pointerdown="onLanePointer"
              @wheel.passive="onLaneWheel"
            />
            <!-- The steps screen's captions and tools, over the canvas; the
                 music is set in the room between them (turn 14, 14a, 14c). -->
            <template v-if="learnShown">
              <div ref="learnHead" class="learn-head">
                <span class="ttl">{{ learnCaption }}<span v-if="totalLoops > 1" class="wide"> IN THE RUN</span></span>
                <span v-if="learnAsideText" class="ttl aside">{{ learnAsideText }}</span>
              </div>
              <div ref="learnTools" class="learn-tools">
                <button class="act" :class="{ on: listening }" :aria-pressed="listening" @click="toggleListen">
                  <svg
                    viewBox="0 0 16 16"
                    width="14"
                    height="14"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.3"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M1.6 6.2h2.1L7 3.4v9.2L3.7 9.8H1.6z" fill="currentColor" />
                    <path d="M9.5 6.1a2.7 2.7 0 0 1 0 3.8" />
                    <path d="M11.7 4.2a5.6 5.6 0 0 1 0 7.6" />
                  </svg>
                  <span>{{ listening ? "STOP LISTENING" : "LISTEN" }}</span>
                </button>
                <button
                  class="act"
                  :class="{ on: noteByNote }"
                  :aria-pressed="noteByNote"
                  @click="setNoteByNote(!noteByNote)"
                >
                  NOTE BY NOTE
                </button>
                <span v-if="noteByNote && onsets.length" class="pill">NOTE {{ walkIndex + 1 }} OF {{ onsets.length }}</span>
                <span v-if="noteByNote" class="hint">Waiting for the ringed note. Play it to move on; a wrong key lights and the ring waits.</span>
                <span v-else-if="listening" class="hint">The step plays once at its own tempo. The keys light as their notes sound.</span>
                <span v-else class="hint">Try the keys here as much as you like: they light and sound, and <b>nothing is graded until you start</b>.</span>
              </div>
            </template>
          </div>
          <PianoKeyboard
            v-if="!pageStage"
            :rotated="!notationOn && settings.laneOrientation === 'horizontal'"
            :degrees="settings.noteLabel === 'degree'"
            :key-fifths="keyFifths"
            :active="keysLit"
            :low-note="pianoRange[0]"
            :high-note="pianoRange[1]"
            :used="lessonPitches"
            :names="pitchNames"
            :pops="pops"
            :cued="cuedKeys"
            @note-on="(n, v) => noteOn(n, v, 'click')"
            @note-off="noteOff"
          />
          <div v-if="toast" class="toast">{{ toast }}</div>
        </div>

        <!-- Naming a bar by hand. Anchored on the block that was clicked
             rather than dropped from the bar: the block is the subject, and
             the stage has room under it that the 34px bar does not. -->
        <div
          v-if="chordMenu"
          class="menu chord-menu"
          role="menu"
          :style="{ left: `${chordMenu.x}px`, top: `${chordMenu.y}px` }"
        >
          <div class="menu-head">BAR {{ lessonBarOnLane(chordMenu.bar) + 1 }}</div>
          <button
            class="menu-row"
            :class="{ on: chordOverrides[chordMenu.bar] === undefined }"
            role="menuitemradio"
            :aria-checked="chordOverrides[chordMenu.bar] === undefined"
            @click="pickChord(null)"
          >
            AUTO<i>{{ chordMenuDerived ?? "—" }}</i>
          </button>
          <button
            v-for="c in chordChoices"
            :key="c.degree"
            class="menu-row"
            :class="{ on: chordOverrides[chordMenu.bar] === c.degree }"
            role="menuitemradio"
            :aria-checked="chordOverrides[chordMenu.bar] === c.degree"
            @click="pickChord(c.degree)"
          >
            {{ c.roman }}<i>{{ c.name }}</i>
          </button>
        </div>
      </section>

      <!-- A song's run: its results, glued to the steps column's left. -->
      <RunSummary
        v-if="resultsShown && runResult"
        layout="column"
        :lesson-name="lesson.name"
        :instrument="lesson.instrument"
        :bpm="runResult.bpm"
        :bars="lesson.bars"
        :repeats="totalLoops"
        :note-count="gradedCount"
        :accuracy="runResult.accuracy"
        :best-combo="runResult.bestCombo"
        :previous-best="runResult.previousBest"
        :tally="runResult.tally"
        :holds="runResult.holds"
        :wrong="runResult.wrong"
        :attempts="runResult.attempts"
        :step="runResult.step"
        :lanes="runResult.lanes"
        :pitch-names="pitchNames"
        :base-bpm="lesson.bpm"
        @again="onPlay"
        @step="selectStep"
        @close="park"
      />

      <StepsColumn
        v-if="stepsShown && songNow"
        :label="songNow.named ? 'STEPS' : 'PARTS'"
        :passed="songNow.passedCount"
        :total="songNow.steps.length"
        :cards="cards"
        :selected="selectedCard"
        :just-passed="justPassedCard"
        :back="resultsShown ? '✕ BACK TO THE STEP' : '✕ LESSONS'"
        @select="(i: number) => selectStep(cards[i].lessonId, cards[i].hand)"
        @start="onPlay"
      />

      <aside v-if="settings.monitorOpen && view === 'trainer'" class="monitor">
        <MidiMonitor :rows="log" @clear="log = []" @collapse="settings.monitorOpen = false" />
      </aside>
    </main>

    <!-- A plain lesson's run: the summary sheet over the lane. -->
    <RunSummary
      v-if="runComplete && runResult && view === 'trainer' && !song"
      :lesson-name="lesson.name"
      :instrument="lesson.instrument"
      :bpm="runResult.bpm"
      :bars="lesson.bars"
      :repeats="totalLoops"
      :note-count="gradedCount"
      :accuracy="runResult.accuracy"
      :best-combo="runResult.bestCombo"
      :previous-best="runResult.previousBest"
      :tally="runResult.tally"
      :holds="runResult.holds"
      :wrong="runResult.wrong"
      :attempts="runResult.attempts"
      :step="runResult.step"
      :cleared="runResult.cleared"
      :lanes="runResult.lanes"
      :pitch-names="pitchNames"
      :base-bpm="lesson.bpm"
      @again="onPlay"
      @close="goHome"
    />

    <CalibrationDialog
      v-if="calOpen"
      :latency-ms="settings.latencyMs"
      :active="calibration.active.value"
      :lead-in="calibration.leadIn.value"
      :taps="calibration.errors.value.length"
      :result="calibration.result.value"
      :has-device="connectedIndex !== null"
      @start="calibration.start"
      @stop="calibration.finishEarly"
      @set="setLatency"
      @close="closeCalibration"
    />

    <ImportDialog
      v-if="importOpen"
      :file-name="importFileName"
      :analysis="importAnalysis"
      :error="importError ?? importResult?.error ?? null"
      :instrument="importInstrument ?? importAnalysis?.instrument ?? 'pads'"
      @instrument="(i: InstrumentType) => (importInstrument = i)"
      @remap="(m) => (importPadOverrides = { ...importPadOverrides, [m.pitch]: m.pad })"
      @confirm="confirmImport"
      @close="closeImport"
    />

    <!-- Last, and outside the bar, so it is clipped by nothing and painted
         over everything. It finds its own targets by `data-tip`. -->
    <BarTooltip ref="barTips" :suppressed="openMenu !== null" />
  </div>
</template>

<style scoped>
.app {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--win);
}

/* ============================ transport bar ============================ */

.bar {
  position: relative;
  height: var(--bar-h);
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--gap-bar);
  /* The trainer bar carries far more than home's and is the one that runs out
     of width, so it runs tighter (handoff 11 §3.1). Home keeps 9px. */
  /* Left inset clears the macOS traffic lights, which end around 66px. 72px
     left the ✕ almost touching the zoom button; 84px gives it the same kind
     of breathing room the controls have between themselves. */
  padding: 0 10px 0 84px;
  background: var(--bar);
  border-bottom: 1px solid var(--bar-line);
  /* This is a titlebar, so it never shows an I-beam and never selects — the
     body rule covers the second part, this one restates it because the bar is
     where it matters most. */
  cursor: default;
  -webkit-user-select: none;
  user-select: none;
  /* One row, always — a second row would break the 34px titlebar. Note this
     must NOT clip: the pad-layout, device and volume dropdowns hang below the
     bar, and `overflow: auto` here would cut them off at 34px. The window's
     floor is what keeps the row whole; squeezed under it, the spacers give
     way first and then the lesson title. */
  flex-wrap: nowrap;
}
.bar.trainer { gap: 7px; }
.spacer { flex: 1; min-width: 0; }
.divider {
  width: 1px;
  height: 18px;
  flex: none;
  background: var(--bar-line);
}

/* Every bar control is 20px tall; the mono label style is shared. */
.ico,
.transport,
.seg,
.field,
.seg-i {
  font-family: var(--mono);
  font-size: 8.5px;
  font-weight: 500;
  letter-spacing: 1.1px;
}

/* The reference draws ▤ a shade larger than the ✕ — it is an open outline
   where the ✕ is a solid stroke, so it needs the extra pixel to carry the
   same weight on screen. The import button used to share this rule; it is an
   SVG now (handoff 08 §2) and sizes itself. */
.ico.mon {
  font-size: 10px;
}

.ico {
  /*
   * Regular, not the 500 the shared rule sets, matching the reference. These
   * buttons hold Unicode symbols — ✕ ◐ ☀ ▤ — that Geist Mono does not
   * carry, so they come from a fallback face that has no medium weight and
   * synthesises one. Same thickened-outline problem as a missing SemiBold,
   * just at 9px.
   */
  font-weight: 400;
  width: 20px;
  height: 20px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--r-field);
  background: var(--face);
  box-shadow: var(--outline);
  color: var(--txt2);
  font-size: 9px;
  letter-spacing: 0;
  cursor: pointer;
}
.ico:hover { background: var(--hover); color: var(--txt); }
/* Handoff 10 draws the disabled orientation at 0.32. */
.seg-i:disabled { opacity: 0.32; cursor: default; }
.seg-i:disabled:hover { background: none; }
.ico:focus-visible,
.transport:focus-visible,
.seg-i:focus-visible,
.field:focus-visible {
  outline: 1px solid var(--head);
  outline-offset: 1px;
}

.transport {
  height: 20px;
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 8px;
  border: none;
  border-radius: var(--r-field);
  cursor: pointer;
}
/* Drawn, not typed: a `■` glyph centres on the font's baseline and sits
   visibly high next to the caps of the label. */
.tglyph { flex: none; display: block; background: currentColor; }
.tglyph.sq { width: 6px; height: 6px; }
.tglyph.tri {
  width: 0;
  height: 0;
  background: none;
  border-left: 7px solid currentColor;
  border-top: 4px solid transparent;
  border-bottom: 4px solid transparent;
}
.transport.is-stop { background: var(--stop); color: var(--stop-txt); }
.transport.is-start { background: var(--start); color: var(--start-txt); }

/* Recessed field — the tempo readout and the volume slider sit in one. */
.field {
  height: 20px;
  flex: none;
  display: inline-flex;
  align-items: center;
  padding: 0 7px;
  border-radius: var(--r-field);
  background: var(--track);
  box-shadow: var(--outline);
}
/* The key chip is the design's read-out with a way into the list added.
   Handoff 11 §1.5 draws it as a plain `.field`: `gap: 5px`, `0 7px` padding,
   `KEY` in `--txt3` beside the key in `--txt`. Those two numbers are the whole
   look, and losing them is what made it read as a different kind of control —
   `KEY` and the key ran together into `KEYC maj` inside a 2px inset.

   They were lost to a split control that no longer exists: for one commit the
   label half switched degree mode and the caret half opened the list, which
   wanted its own geometry. `NOTE | DEGREE` came back and took that job with
   it; the markup reverted and this did not.

   One button, so the whole chip inverts when the menu is open — there is no
   longer a half that means something different from the other. */
.keychip { gap: 5px; cursor: pointer; border: none; color: inherit; }
.keychip .k { font-family: var(--mono); font-size: 9.5px; letter-spacing: 1.2px; color: var(--txt3); }
.keychip b { font-family: var(--mono); font-size: 9.5px; font-weight: 500; color: var(--txt); }
.keychip:hover { background: var(--hover); }
.keychip.open { background: var(--active); }
.keychip.open .k { color: var(--active-txt); opacity: 0.65; }
.keychip.open b,
.keychip.open .caret { color: var(--active-txt); }
.keychip .caret { font-size: 6.5px; font-style: normal; color: var(--txt3); opacity: 1; }
.keychip:focus-visible { outline: 1px solid var(--head); outline-offset: 1px; }
/* The dropdown hangs off the chip, so the wrapper must not clip it. And it
   must not shrink: it is the bar's flex item, not the chip, so it gave way
   beside a title too long to fit and the chip, which cannot, ran 11px over
   `NOTE` — every step of a built-in song has such a title. The title gives
   way alone. */
.keychip-wrap { position: relative; display: inline-flex; flex: none; }
/* The VIEW chip is the key chip with nothing to report: the stage says which
   view is up, and the menu says the rest (turn 13, on the user's word). */
.viewchip b { letter-spacing: 1.2px; }
/* Two groups in one menu, a hairline between them, as 13a draws it. */
.menu-head.rule { margin-top: 4px; padding-top: 9px; border-top: 1px solid var(--hair); }
/* A row that means nothing in this view: the spacing, in a roll. */
.menu-row:disabled { opacity: 0.4; cursor: default; }
.menu-row:disabled:hover { background: none; }
.menu-row.on:disabled:hover { background: var(--active); }

.tempo {
  gap: 5px;
  cursor: ns-resize;
  touch-action: none;
}
.tempo-val {
  font-size: 9.5px;
  font-weight: 500;
  line-height: 1;
  /* Untracked, as in the reference. The shared control rule adds 1.1px, which
     on a numeric readout just spaces the digits out and widens the field. */
  letter-spacing: normal;
  color: var(--txt);
  /* Pinned to the widest reading, "160.0". The readout used to size to its
     content, so the whole bar shifted when the tempo crossed 100 — and the
     window floor is measured against this width. Mono plus tabular numerals
     means 5ch is exactly five digits, so the input can match it and opening
     the field moves nothing. */
  display: inline-block;
  width: 5ch;
  text-align: right;
}
.tempo-input {
  padding: 0;
  border: none;
  background: none;
  outline: none;
  caret-color: var(--head);
}
.tempo.editing { cursor: text; }
.tempo .unit {
  font-family: var(--mono);
  font-size: 9.5px;
  /* Lighter than the value it labels — the reference leaves this at 400. */
  font-weight: 400;
  letter-spacing: 1.2px;
  line-height: 1;
  color: var(--txt3);
}

/* Volume isn't in the design's control list; it gets the same 20px icon
   treatment as the others, with the slider in a popover so the bar keeps
   its width budget. */
.volwrap { position: relative; display: inline-flex; }
.ico.on { background: var(--active); color: var(--active-txt); }
/* Right-anchored: this control sits near the window edge, so a left-anchored
   panel would hang off-screen. */
.menu.vol-menu { left: auto; right: 0; width: 172px; padding: 4px 10px 10px; }
/* Three faders stacked; the gap is what separates one row's label from the
   row above it, so the reading belongs to the right slider. */
.vol-row + .vol-row { margin-top: 9px; }
.vol-menu .menu-head { display: flex; justify-content: space-between; padding-left: 0; padding-right: 0; }
.vol-menu .menu-head b { color: var(--txt); font-weight: 500; font-size: 9.5px; }
.vol-menu input {
  width: 100%;
  height: 2px;
  appearance: none;
  background: var(--hair);
  border-radius: 2px;
  cursor: pointer;
}
.vol-menu input::-webkit-slider-thumb {
  appearance: none;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--txt2);
}

/* 2-up (or n-up) segment on a recessed track. */
.seg {
  height: 20px;
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: var(--r-field);
  background: var(--track);
  box-shadow: var(--outline);
}
.seg-wrap { position: relative; display: inline-flex; }
/* This wrapper sits inside the seg's 2px padding, so `.menu`'s top offset
   starts 2px lower than it does for the device and mixer wrappers, which are
   direct children of the bar. Pull it back so all three panels hang from the
   same line. */
.seg-wrap .menu { top: 23px; }
.seg-i {
  height: var(--seg-item-h);
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 7px;
  border: none;
  border-radius: var(--r-item);
  background: none;
  color: var(--txt2);
  cursor: pointer;
  white-space: nowrap;
}
.seg-i.icon {
  /* Regular, like `.ico`: these are Unicode symbols from a fallback face, and
     a medium weight there is synthesised rather than drawn. */
  font-weight: 400;
  width: 20px;
  padding: 0;
  justify-content: center;
  font-size: 9px;
  letter-spacing: 0;
}
/* The colour-mode cells: the arrow pair's geometry (20 x 16, 2px gap and
   padding from `.seg`), holding three 2.5 x 9px bars 1.5px apart — a
   miniature of the palette that state produces (handoff 12 §2). */
/* A `seg-i` standing on its own rather than inside a `.seg` pair, so it has
   to bring the group's own chrome with it. */
.solo {
  height: 20px;
  flex: none;
  padding: 0 8px;
  border-radius: var(--r-field);
  background: var(--track);
  box-shadow: var(--outline);
}
/* The one control whose on-state is *not* the bar's inverted chip: looping is
   a region you picked, and the app already has a colour for that — the amber
   that rings a chosen card on the home screen, and that edges the region on
   the strip. Reading the two as one thing is the point.

   Named with `.seg-i` so it outranks `.seg-i.on`, which is declared later and
   would otherwise win the tie on source order alone and give this the ordinary
   inverted chip. */
.seg-i.loop.on,
.seg-i.loop.on:hover {
  background: var(--led1);
  color: var(--active-txt);
  box-shadow: none;
}

/* The strip only invites a drag while there is a region to drag. */
.overview.loopable { touch-action: none; }
.overview.grab-edge { cursor: ew-resize; }
.overview.grab-body { cursor: grab; }

.swatch { width: 20px; padding: 0; justify-content: center; }
/* Squeezed under the bar's natural width, the colour cells give way first,
   20px to 14px, and only then the title truncates: handoff 12 §4's lever,
   spent by turn 12, whose PAGE added 41px to the piano bar. The shrink factor
   is huge so the cells take the whole shortfall until they reach their floor
   (3 x 14 + gaps + padding = 50); the sample inside is 10.5px, so a 14px cell
   still holds it whole. Above the natural width nothing changes. */
.seg.colours { flex: 0 1000 auto; min-width: 50px; }
.seg.colours .swatch { flex: 0 1 20px; min-width: 14px; }
.bars { display: flex; align-items: center; gap: 1.5px; }
.bars i { display: block; width: 2.5px; height: 9px; border-radius: 0.5px; }
.s-perfect { background: var(--rate-perfect); }
.s-great { background: var(--rate-great); }
.s-early { background: var(--led1); }
.s-off { background: var(--swatch-off); }
/* Selected takes the segment's normal fill *plus* a ring in the home screen's
   selected-card accent — the first use of that accent inside a trainer
   control, linking "the thing you picked" across the two screens. A solid
   accent fill was drawn first and swallowed the amber bar inside the "all
   colours" icon: the icon's own content collides with it (§3). */
.swatch.on { background: var(--active); box-shadow: inset 0 0 0 1.5px var(--led1); }
.swatch.on:hover { background: var(--active); }

.seg-i:hover { background: var(--hover); }
/* Light inverts on-state to a dark chip rather than lightening it — every
   surface is the same grey, so a lighter fill would read as nothing. */
.seg-i.on { background: var(--active); color: var(--active-txt); }
.seg-i.on:hover { background: var(--active); }
/* Direction icons take the accent when active in dark, the inverted ink in light. */
:root[data-theme="dark"] .seg-i.icon.on { color: var(--head); }
.caret { font-size: 6.5px; font-style: normal; opacity: 0.7; }

.wordmark {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  font-family: var(--mono);
  font-size: 8.5px;
  font-weight: 500;
  letter-spacing: 1.1px;
  color: var(--txt);
  pointer-events: none;
}
.count {
  flex: none;
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  font-size: 11px;
  color: var(--txt2);
}
.count i {
  font-style: normal;
  font-size: 7.5px;
  letter-spacing: 1.2px;
  color: var(--txt3);
}

.title {
  /* The one elastic thing in the bar. Every control is a fixed size, so the
     lesson name is what has to give: `flex: none` let an imported clip with a
     long name push the controls off the edge. Shrinking with an ellipsis
     means no name can break the row, whatever it is called. */
  flex: 0 1 auto;
  /* Last to give, and never all the way: 36px still reads as a name that has
     been cut rather than as an empty gap where a title should be. */
  min-width: 36px;
  font-family: var(--sans);
  font-size: 11.5px;
  font-weight: 500;
  letter-spacing: 0;
  color: var(--txt);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.scores {
  flex: none;
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
}
.score { display: inline-flex; align-items: baseline; gap: 3px; }
.score .k {
  font-family: var(--mono);
  font-size: 7.5px;
  font-weight: 400;
  font-style: normal;
  letter-spacing: 1.2px;
  color: var(--txt3);
}
.score b { font-size: 13px; font-weight: 400; }
.v-acc { color: var(--rate-perfect); }
.v-cmb { color: var(--rate-early); }
.v-best { color: var(--txt); }
.score b.idle { color: var(--txt3); }

/* Link (M6) — the peer count is a badge so the control stays 20px wide. */
.link { position: relative; }
/* Dark only. `.link.on` and `.ico.on` have equal specificity and this is the
   later rule, so it replaces the on-chip's `--active-txt`; in light `--head`
   IS `--active`, which painted the chain icon in the chip's own colour and
   made it disappear exactly when Link was running. Light keeps
   `--active-txt` from `.ico.on`. */
:root[data-theme="dark"] .link.on { color: var(--head); }
/* Refused, or alone past the wait (16b): the badge turns the bar's chrome
   accent, which says "look here" and is no rating. */
.link.link-refused .peerbadge,
.link.link-alone .peerbadge { background: var(--led1); color: var(--on-led1); }
.peerbadge {
  position: absolute;
  top: -4px;
  right: -4px;
  min-width: 11px;
  padding: 0 2px;
  border-radius: 6px;
  background: var(--head);
  color: var(--win);
  font-size: 7.5px;
  font-style: normal;
  font-weight: 500;
  letter-spacing: 0;
  line-height: 11px;
  text-align: center;
}

.mon.on { background: var(--mon-tab); color: var(--mon-icon); }

/* Dropdown — anchored under its control. The surface and its rows are in
   `styles.css`, shared with the device and key menus. */
.menu { position: absolute; top: 25px; left: 0; }
/* An open panel hangs below the bar and over the lane canvas. */
.bar.menu-open { z-index: 30; }
.menu-row b { font-weight: 500; }
.menu-row em { font-style: normal; color: var(--txt3); margin-left: 6px; font-size: 11.5px; }
/* A row's trailing value — the key a choice spells, the chord a bar gets.
   Pushed right and set in mono so the column reads down the list. */
.menu-row i {
  margin-left: auto;
  font-style: normal;
  font-family: var(--mono);
  font-size: 10px;
  color: var(--txt3);
}
.menu-row.on i { color: var(--active-txt); opacity: 0.7; }

/* Anchored on the block it names, not dropped from the bar, so it is
   positioned in viewport coordinates and translated clear of the cursor. */
.chord-menu {
  position: fixed;
  top: 0;
  left: 0;
  width: 168px;
  transform: translate(-50%, calc(-100% - 10px));
}

/* ================================ body ================================ */

/* The monitor is a real column, so the lane area reflows into what is left
   rather than being covered — and so are a song's steps and a run's results
   beside them (`bodyColumns`). Nothing else moves. */
.body {
  flex: 1;
  min-height: 0;
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
}

.stage {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: var(--gap-section);
  padding: var(--pad-win);
}

.overview {
  height: var(--overview-h);
  flex: none;
  width: 100%;
  border-radius: var(--r-panel);
}

.lane-wrap {
  position: relative;
  flex: 1;
  min-height: 0;
}
.lane-canvas {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: var(--r-panel);
}

.piano-stage {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: var(--gap-section);
}
/* Rows are semitones, so the keyboard stands on its side beside them. */
.piano-stage.horizontal { flex-direction: row-reverse; }
/* Sheet reads by staff position rather than by row, so the keyboard lies flat
   under the staff and names the notes (handoff 10 §1.6) rather than lining up
   with anything. It overrides `.horizontal`, which sheet also carries. */
.piano-stage.sheet { flex-direction: column; }
.piano-stage.sheet :deep(.keyboard) { flex: none; height: 108px; }
/* Pages have no keyboard under them, so the desk takes the whole stage. */
.piano-stage.page { gap: 0; }
/* The canvas's place in the stage, and what is laid over it. */
.lane-box { position: relative; flex: 1; min-height: 0; min-width: 0; }

/* ----------------------------------------------- a step written out to learn */
/* The captions along the top and the tools along the bottom are laid over the
   canvas — the roll's rows have to stay level with the keyboard's keys — and
   the music is set in the room between (`learnInsets`). As turn 14 draws them;
   past a narrow pane the asides go, the buttons stay. */
/* Nothing of them leaves the box. With the monitor, a run's results and the
   steps all up at the window's floor the stage is 102px wide, and the two
   buttons, which do not shrink, were drawn across the results beside it. */
.lane-box.learn { container-type: inline-size; overflow: hidden; }
.learn-head,
.learn-tools {
  position: absolute;
  left: 0;
  right: 0;
  display: flex;
  gap: 12px;
  pointer-events: none;
}
.learn-head { top: 0; align-items: baseline; padding: 14px 18px 8px; }
.learn-head .ttl {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--mono);
  font-size: 8.5px;
  font-weight: 500;
  letter-spacing: 1.1px;
  color: var(--txt3);
}
.learn-head .aside { margin-left: auto; flex: none; }
.learn-tools { bottom: 0; align-items: center; gap: 8px; padding: 8px 18px 14px; }
.learn-tools .act {
  pointer-events: auto;
  height: 26px;
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 0 11px;
  border: none;
  border-radius: var(--r-field);
  background: var(--lane);
  color: var(--txt2);
  box-shadow: inset 0 0 0 1px var(--hair);
  font-family: var(--mono);
  font-size: 8.5px;
  font-weight: 500;
  letter-spacing: 1.1px;
  white-space: nowrap;
  cursor: pointer;
}
.learn-tools .act:hover { background: var(--hover); color: var(--txt); }
.learn-tools .act.on,
.learn-tools .act.on:hover { background: var(--active); color: var(--active-txt); box-shadow: none; }
.learn-tools .pill {
  flex: none;
  padding: 0 2px;
  font-family: var(--mono);
  font-size: 8.5px;
  font-weight: 500;
  letter-spacing: 1.1px;
  color: var(--txt);
}
.learn-tools .hint {
  min-width: 0;
  margin-left: auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--sans);
  font-size: 11.5px;
  color: var(--txt3);
}
.learn-tools .hint b { font-weight: 500; color: var(--txt2); }
@container (max-width: 760px) {
  .learn-tools .hint { display: none; }
  .learn-head .aside { display: none; }
}
@container (max-width: 560px) {
  .learn-head .wide { display: none; }
}

.toast {
  position: absolute;
  left: 50%;
  bottom: 18px;
  transform: translateX(-50%);
  padding: 7px 12px;
  border-radius: var(--r-field);
  background: var(--bar);
  box-shadow: inset 0 0 0 1px var(--hair);
  color: var(--txt);
  font-family: var(--sans);
  font-size: 12.5px;
  white-space: nowrap;
  /* It stays on its own stage: on one too narrow for its words it is cut
     short, where it was drawn across the column beside it. */
  max-width: calc(100% - 24px);
  overflow: hidden;
  text-overflow: ellipsis;
}

.monitor {
  min-width: 0;
  display: flex;
  padding: var(--pad-win) var(--pad-win) var(--pad-win) 0;
}

/* No responsive drop-outs. The window floor (`minWidth` in tauri.conf.json)
   is the measured width at which every control fits at its natural size, so
   nothing has to be hidden to keep the single row, and the elastic title
   absorbs any lesson name. If the floor is ever lowered, a drop order has to
   come back with it. */
</style>
