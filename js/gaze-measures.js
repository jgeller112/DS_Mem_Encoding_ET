/* Gaze measures for the encoding pictures, computed automatically at the end of each trial.
 *
 * ROIs: the LEFT and RIGHT halves of the screen (split at viewport_width / 2).
 * Gaze samples arrive at an uneven rate, so looking TIME is computed from the samples:
 * each sample counts from its own timestamp until the next sample's, clipped to the picture's
 * presentation window [0, duration]. A gap longer than MAX_GAP_MS is treated as lost tracking
 * (only the first MAX_GAP_MS is credited), so a dropout is not counted as looking.
 */
var GazeMeasures = (function () {
  "use strict";

  const MAX_GAP_MS = 100;
  /** A trial counts as valid (and enters the summary) if at least this share of the 5 s was tracked. */
  const MIN_TRACKED_PROP = 0.5;

  const round = (v, d = 3) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);

  /**
   * @param samples   [{x, y, t}] in px; t in ms from picture onset
   * @param W, H      viewport size in px
   * @param duration  presentation time in ms
   * @param objectSide "left" | "right" (from the stimulus list)
   */
  function sideStats(samples, W, H, duration, objectSide) {
    const mid = W / 2;
    const s = (samples || [])
      .filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.t))
      .sort((a, b) => a.t - b.t);
    const regionOf = (p) => (p.x < 0 || p.x > W || p.y < 0 || p.y > H ? "offscreen" : p.x < mid ? "left" : "right");

    const ms = { left: 0, right: 0, offscreen: 0 };
    for (let i = 0; i < s.length; i++) {
      const start = Math.max(0, s[i].t);
      const nextT = i + 1 < s.length ? s[i + 1].t : duration;
      const end = Math.min(duration, nextT, s[i].t + MAX_GAP_MS);
      if (end <= start) continue;
      ms[regionOf(s[i])] += end - start;
    }

    const onScreen = ms.left + ms.right;
    const tracked = onScreen + ms.offscreen;
    const other = objectSide === "left" ? "right" : "left";
    const hasSide = objectSide === "left" || objectSide === "right";

    return {
      roi_definition: "screen halves",
      roi_midline_x: Math.round(mid),
      viewport_width: W,
      viewport_height: H,
      // looking time (ms) in each ROI during the picture
      left_ms: Math.round(ms.left),
      right_ms: Math.round(ms.right),
      offscreen_ms: Math.round(ms.offscreen),
      tracked_ms: Math.round(tracked),
      lost_ms: Math.round(Math.max(0, duration - tracked)),
      prop_tracked: round(tracked / duration),
      // shares of on-screen looking time
      prop_left: onScreen ? round(ms.left / onScreen) : null,
      prop_right: onScreen ? round(ms.right / onScreen) : null,
      // relative to where the object is
      object_side_ms: hasSide ? Math.round(ms[objectSide]) : null,
      other_side_ms: hasSide ? Math.round(ms[other]) : null,
      prop_object_side: hasSide && onScreen ? round(ms[objectSide] / onScreen) : null,
      object_minus_other_ms: hasSide ? Math.round(ms[objectSide] - ms[other]) : null,
      valid_trial: tracked / duration >= MIN_TRACKED_PROP,
    };
  }

  /** Participant-level summary over valid encoding trials, overall and by emotion / side / interest. */
  function summarize(trials) {
    const valid = trials.filter((t) => t.valid_trial);
    const mean = (xs) => {
      const v = xs.filter((x) => x != null && Number.isFinite(x));
      return v.length ? round(v.reduce((a, b) => a + b, 0) / v.length) : null;
    };
    const describe = (set) => ({
      n: set.length,
      mean_prop_object_side: mean(set.map((t) => t.prop_object_side)),
      mean_object_side_ms: mean(set.map((t) => t.object_side_ms)),
      mean_other_side_ms: mean(set.map((t) => t.other_side_ms)),
      mean_prop_left: mean(set.map((t) => t.prop_left)),
    });
    const by = (key) => {
      const out = {};
      for (const t of valid) {
        const k = t[key] == null ? "NA" : String(t[key]);
        (out[k] = out[k] || []).push(t);
      }
      return Object.fromEntries(Object.entries(out).map(([k, set]) => [k, describe(set)]));
    };
    return {
      n_trials: trials.length,
      n_valid_trials: valid.length,
      min_tracked_prop: MIN_TRACKED_PROP,
      mean_prop_tracked: mean(trials.map((t) => t.prop_tracked)),
      overall: describe(valid),
      by_emotion: by("emotion"),
      by_object_side: by("object_side"),
      by_condition: by("condition"),
      by_interest: by("interest"),
    };
  }

  return { sideStats, summarize, MAX_GAP_MS, MIN_TRACKED_PROP };
})();
