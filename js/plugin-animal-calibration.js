/**
 * jsPsychAnimalCalibration: calibration and validation for SaccadeJS, using cartoon animals
 * that pop up and wiggle at each point instead of plain dots.
 *
 *   mode "calibrate": at each point, waits for the eyes to settle, then calls the SaccadeJS
 *                     extension's calibratePoint(); fits the calibration after the last point.
 *   mode "validate":  at each point, records live gaze and reports accuracy
 *                     (median_error_px, median_error_viewport, percent_in_roi, raw_gaze ...), plus
 *                     percent_correct_half: for animals left or right of centre, the % of gaze samples
 *                     on the same half of the screen as the animal (the left/right ROIs of the task).
 *
 * manual_advance: each animal waits until the researcher presses Space/Enter (or clicks the
 * animal), e.g. over Zoom remote control, once they can see the participant is looking at it.
 * Recording starts at that moment (after manual_delay ms).
 *
 * gaze_source "mouse" skips the tracker (calibration only animates; validation measures the
 * pointer), so the whole experiment can be tested without a webcam.
 */
var jsPsychAnimalCalibration = (function (jspsych) {
  "use strict";

  const P = jspsych.ParameterType;

  // Points as [x, y] in percent of the window.
  const CAL_POINTS = [
    [10, 10], [50, 10], [90, 10],
    [10, 50], [50, 50], [90, 50],
    [10, 90], [50, 90], [90, 90],
  ];
  // The check is about left vs right (what the task measures), so there are no centre points.
  const VAL_POINTS = [
    [20, 20], [80, 20],
    [20, 50], [80, 50],
    [20, 80], [80, 80],
  ];
  const ANIMALS = ["🐶", "🐱", "🐰", "🐸", "🦉", "🐻", "🐼", "🦊", "🐯", "🐷", "🐵", "🦁", "🐨", "🐮", "🐥"];

  const info = {
    name: "animal-calibration",
    version: "1.0.0",
    parameters: {
      mode: { type: P.SELECT, options: ["calibrate", "validate"], default: "calibrate" },
      /** [x, y] pairs in percent of the window. Default: 9 to calibrate, 6 to validate. */
      points: { type: P.COMPLEX, default: null },
      randomize_order: { type: P.BOOL, default: true },
      /** Time from the animal appearing until recording starts, so the eyes can land. */
      settle_duration: { type: P.INT, default: 1000 },
      /** Recording time per point. Default 700 ms (calibrate) / 1000 ms (validate). */
      capture_duration: { type: P.INT, default: null },
      gap_duration: { type: P.INT, default: 250 },
      /** Animal size in px. */
      size: { type: P.INT, default: 110 },
      /** Validation: samples within this many px of the point count as "in ROI". */
      roi_radius: { type: P.INT, default: 150 },
      gaze_source: { type: P.SELECT, options: ["saccade", "mouse"], default: "saccade" },
      /** Draw the current gaze estimate as a red dot (debugging). */
      show_gaze: { type: P.BOOL, default: false },
      sound: { type: P.BOOL, default: true },
      /** Ridge penalty for fitCalibration; null lets SaccadeJS choose. */
      lambda: { type: P.FLOAT, default: null },
      /** Discard earlier calibration points before starting. */
      clear_previous: { type: P.BOOL, default: true },
      /** Researcher advances each point (Space / Enter / click on the animal) instead of a timer. */
      manual_advance: { type: P.BOOL, default: false },
      /** Manual mode: wait this long after the key press before recording. */
      manual_delay: { type: P.INT, default: 200 },
      processing_message: { type: P.HTML_STRING, default: "Just a moment…" },
    },
    data: {
      mode: { type: P.STRING },
      gaze_source: { type: P.STRING },
      animals_shown: { type: P.STRING, array: true },
      points_percent: { type: P.COMPLEX },
      points_px: { type: P.COMPLEX },
      viewport_width: { type: P.INT },
      viewport_height: { type: P.INT },
      frames_per_point: { type: P.INT, array: true },
      failed_points: { type: P.INT, array: true },
      lambda: { type: P.FLOAT },
      fit: { type: P.COMPLEX },
      raw_gaze: { type: P.COMPLEX },
      average_offset: { type: P.COMPLEX },
      percent_in_roi: { type: P.FLOAT, array: true },
      percent_correct_half: { type: P.FLOAT },
      percent_correct_left: { type: P.FLOAT },
      percent_correct_right: { type: P.FLOAT },
      percent_correct_half_by_point: { type: P.FLOAT, array: true },
      median_error_px: { type: P.FLOAT },
      median_error_viewport: { type: P.FLOAT },
      median_error_width: { type: P.FLOAT },
      samples_per_sec: { type: P.FLOAT },
      error: { type: P.STRING },
      manual_advance: { type: P.BOOL },
      manual_wait_ms: { type: P.INT, array: true },
      rt: { type: P.INT },
    },
  };

  const median = (v) => {
    const s = v.filter(Number.isFinite).sort((a, b) => a - b);
    if (!s.length) return null;
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const round1 = (v) => Math.round(v * 10) / 10;
  const mean = (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);

  // A tiny Web Audio "pop" so the animals are more engaging. No audio files needed.
  let audioCtx = null;
  function pop(freq) {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const t = audioCtx.currentTime;
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = "sine";
      o.frequency.setValueAtTime(freq, t);
      o.frequency.exponentialRampToValueAtTime(freq * 2, t + 0.12);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      o.connect(g).connect(audioCtx.destination);
      o.start(t);
      o.stop(t + 0.22);
    } catch (e) {
      /* sound is optional */
    }
  }

  class AnimalCalibrationPlugin {
    constructor(jsPsych) {
      this.jsPsych = jsPsych;
    }

    trial(display_element, trial) {
      const jsPsych = this.jsPsych;
      const useMouse = trial.gaze_source === "mouse";
      const ext = useMouse ? null : jsPsych.extensions.saccade;
      if (!useMouse && !ext) {
        throw new Error("animal-calibration needs the SaccadeJS extension registered in initJsPsych().");
      }
      const calibrating = trial.mode === "calibrate";
      const captureMs = trial.capture_duration ?? (calibrating ? 700 : 1000);
      const deferred = !!(ext && ext.getMode && ext.getMode() === "deferred");
      const t0 = performance.now();

      display_element.innerHTML = `<div class="ac-stage" id="ac-stage"></div><div class="ac-gaze" id="ac-gaze"></div>`;
      const stage = display_element.querySelector("#ac-stage");
      const gazeDot = display_element.querySelector("#ac-gaze");

      const W = window.innerWidth;
      const H = window.innerHeight;
      const declared = trial.points || (calibrating ? CAL_POINTS : VAL_POINTS);
      const points = trial.randomize_order ? jsPsych.randomization.shuffle(declared) : declared.slice();
      const animals = jsPsych.randomization.shuffle(ANIMALS);
      const sleep = (ms) => new Promise((res) => jsPsych.pluginAPI.setTimeout(res, ms));

      // ----- latest gaze (mouse pointer, or SaccadeJS for the debug dot) -----
      let latest = null;
      let finished = false;
      const onMove = (e) => (latest = { x: e.clientX, y: e.clientY, t: performance.now() });
      let offDot = null;
      if (useMouse) window.addEventListener("pointermove", onMove);
      else if (trial.show_gaze) offDot = ext.onGazeUpdate((s) => (latest = { x: s.x, y: s.y, t: performance.now() }));
      let raf = null;
      const drawDot = () => {
        if (finished) return;
        if (trial.show_gaze || useMouse) {
          const fresh = latest && performance.now() - latest.t < 400;
          gazeDot.style.display = fresh || useMouse ? "block" : "none";
          if (latest) gazeDot.style.transform = `translate(${latest.x}px, ${latest.y}px)`;
        }
        raf = requestAnimationFrame(drawDot);
      };
      raf = requestAnimationFrame(drawDot);

      // ----- results -----
      const manualWait = [];
      const shown = [], pointsPx = [], framesPerPoint = [], failedPoints = [], rawGaze = [], pending = [];
      let fit = null;
      let errorText = null;

      // Record gaze for captureMs around target (x, y). Returns rows, or null in deferred mode.
      const record = async (x, y) => {
        const row = (p) => ({ x: Math.round(p.x), y: Math.round(p.y), dx: p.x - x, dy: p.y - y, t: Math.round(p.t - t0) });
        const rows = [];
        if (useMouse) {
          const end = performance.now() + captureMs;
          while (performance.now() < end && !finished) {
            if (latest) rows.push(row({ ...latest, t: performance.now() }));
            await new Promise((r) => requestAnimationFrame(r));
          }
          return rows;
        }
        if (deferred) {
          const stop = ext.collectGaze();
          await sleep(captureMs);
          pending.push(stop().then((samples) => samples.map(row)));
          return null;
        }
        const off = ext.onGazeUpdate((p) => rows.push(row(p)));
        await sleep(captureMs);
        off();
        return rows;
      };

      const run = async () => {
        if (ext) {
          ext.hidePredictions();
          ext.resume();
          if (calibrating && trial.clear_previous) ext.resetCalibration();
        }
        for (let i = 0; i < points.length; i++) {
          const [px, py] = points[i];
          const x = (px / 100) * W;
          const y = (py / 100) * H;
          const animal = animals[i % animals.length];
          shown.push(animal);
          pointsPx.push([Math.round(x), Math.round(y)]);

          const s = trial.size;
          const el = document.createElement("div");
          el.className = "ac-animal";
          Object.assign(el.style, { left: x - s / 2 + "px", top: y - s / 2 + "px", width: s + "px", height: s + "px", fontSize: s * 0.85 + "px" });
          el.textContent = animal;
          stage.appendChild(el);
          void el.offsetWidth; // start the pop-in transition
          el.classList.add("in");
          if (trial.sound) pop(440 + 40 * (i % 6));
          await sleep(350);
          el.classList.add("hold");
          if (trial.manual_advance) {
            // Wait for the researcher: Space or Enter, or a click on the animal.
            const waitStart = performance.now();
            await new Promise((resolve) => {
              let listener = null;
              const go = () => {
                if (listener) jsPsych.pluginAPI.cancelKeyboardResponse(listener);
                el.removeEventListener("pointerdown", go);
                resolve();
              };
              listener = jsPsych.pluginAPI.getKeyboardResponse({
                callback_function: go,
                valid_responses: [" ", "Enter"],
                rt_method: "performance",
                persist: false,
                allow_held_key: false,
              });
              el.style.cursor = "pointer";
              el.addEventListener("pointerdown", go);
            });
            manualWait.push(Math.round(performance.now() - waitStart));
            await sleep(trial.manual_delay);
          } else {
            await sleep(Math.max(0, trial.settle_duration - 350));
          }

          if (calibrating) {
            if (ext) {
              try {
                framesPerPoint.push(await ext.calibratePoint(x, y, { captureMs }));
              } catch (e) {
                console.warn("animal-calibration: point failed", e);
                framesPerPoint.push(0);
                failedPoints.push(i);
              }
            } else {
              await sleep(captureMs);
              framesPerPoint.push(0);
            }
          } else {
            const rows = await record(x, y);
            if (rows) rawGaze.push(rows);
          }

          el.classList.remove("in", "hold");
          el.classList.add("out");
          await sleep(220 + trial.gap_duration);
          el.remove();
        }

        if (deferred && (calibrating || pending.length)) {
          stage.innerHTML = `<div class="ac-message">${trial.processing_message}</div>`;
          if (calibrating) await ext.finishCalibration();
          else rawGaze.push(...(await Promise.all(pending)));
        }
        if (calibrating && ext) fit = ext.fitCalibration(trial.lambda ?? undefined);
      };

      const finish = () => {
        finished = true;
        cancelAnimationFrame(raf);
        if (offDot) offDot();
        window.removeEventListener("pointermove", onMove);

        const data = {
          mode: trial.mode,
          gaze_source: trial.gaze_source,
          animals_shown: shown,
          points_percent: points,
          points_px: pointsPx,
          viewport_width: W,
          viewport_height: H,
          error: errorText,
          manual_advance: trial.manual_advance,
          manual_wait_ms: manualWait,
          rt: Math.round(performance.now() - t0),
        };
        if (calibrating) {
          Object.assign(data, {
            frames_per_point: framesPerPoint,
            failed_points: failedPoints,
            lambda: fit ? fit.lambda : null,
            fit: fit ? fit.fit ?? null : null,
          });
        } else {
          // Per point: mean offset of gaze from the target; error = length of that offset.
          const offsets = rawGaze.map((rows) =>
            rows.length ? { x: mean(rows.map((r) => r.dx)), y: mean(rows.map((r) => r.dy)), n: rows.length } : { x: null, y: null, n: 0 },
          );
          const errs = offsets.filter((o) => o.n > 0).map((o) => Math.hypot(o.x, o.y));
          const diag = Math.hypot(W, H);
          const intervals = rawGaze.filter((r) => r.length > 1).map((r) => (r[r.length - 1].t - r[0].t) / (r.length - 1));
          const mi = mean(intervals);
          // Left/right check: for each animal that is not on the vertical midline, the share of samples
          // on the same screen half (split at W/2, as in the picture ROIs). Off-screen samples count as wrong.
          // Centre animals (x = 50%) get null.
          const mid = W / 2;
          const halfByPoint = rawGaze.map((rows, i) => {
            const px = points[i][0];
            if (px === 50 || !rows.length) return null;
            const targetLeft = px < 50;
            const ok = rows.filter((r) => r.x >= 0 && r.x <= W && r.y >= 0 && r.y <= H && (r.x < mid) === targetLeft).length;
            return round1((100 * ok) / rows.length);
          });
          const lateral = halfByPoint.filter((v) => v !== null);
          const leftPts = halfByPoint.filter((v, i) => v !== null && points[i][0] < 50);
          const rightPts = halfByPoint.filter((v, i) => v !== null && points[i][0] > 50);
          Object.assign(data, {
            percent_correct_half: lateral.length ? round1(mean(lateral)) : null,
            percent_correct_left: leftPts.length ? round1(mean(leftPts)) : null, // pass rule: both sides
            percent_correct_right: rightPts.length ? round1(mean(rightPts)) : null,
            percent_correct_half_by_point: halfByPoint,
            raw_gaze: rawGaze,
            average_offset: offsets,
            percent_in_roi: rawGaze.map((rows) =>
              rows.length ? (100 * rows.filter((r) => Math.hypot(r.dx, r.dy) <= trial.roi_radius).length) / rows.length : 0,
            ),
            median_error_px: median(errs),
            median_error_viewport: errs.length ? median(errs) / diag : null,
            median_error_width: errs.length ? median(errs) / window.innerWidth : null, // share of screen width
            viewport_width: window.innerWidth,
            viewport_height: window.innerHeight,
            samples_per_sec: mi ? 1000 / mi : null,
          });
        }
        display_element.innerHTML = "";
        jsPsych.finishTrial(data);
      };

      run().then(finish, (e) => {
        console.error(e);
        errorText = String((e && e.message) || e);
        finish();
      });
    }
  }

  AnimalCalibrationPlugin.info = info;
  return AnimalCalibrationPlugin;
})(jsPsychModule);
