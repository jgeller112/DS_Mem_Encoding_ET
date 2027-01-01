/* Memory & context encoding with webcam eye tracking (jsPsych 8 + SaccadeJS + DataPipe).
 *
 * The order of screens comes from lists/encoding_CB1.csv (Gorilla-style spreadsheet):
 *   display               what runs
 *   Start                 welcome → fullscreen → intro video (1_Intro)
 *   Practice              (first one) demo video (2_EncDemo); each row: click red dot → picture 5 s → interest question
 *   End_of_prac           video 3_TYpractice
 *   Start_Encoding        video 4_BeginEnc
 *   ET_instr              eye-tracking instructions → camera check → timing check
 *   Cal_instr             step-by-step calibration instructions
 *   Calibration           animal calibration → validation (→ one retry if poor, then the better try is used). After a break: reminder first.
 *   Encoding_Instructions instructions for the main task
 *   Encoding              click red dot → picture 5 s (gaze recorded) → interest question (👍 / 👎)
 *   Break                 rest screen
 *   End                   video 5_TYenc → finish (data saved to DataPipe)
 * Rows sharing a randomise_trials number are shuffled among their own positions (Gorilla rule),
 * so breaks and recalibrations stay put while the 60 pictures are randomised across all blocks.
 *
 * URL options, e.g. index.html?pid=P01
 *   pid=ID         username (skips the username screen; otherwise participants type one in)
 *   mouse=1        no webcam: mouse pointer stands in for gaze (testing)
 *   debug=1        show the gaze dot, camera diagnostics and a summary at the end
 *   manual=0       timed calibration (default is manual: each animal waits for SPACE, pressed by the participant or a researcher over Zoom)
 *   calvideo=0     use the 4 text pages instead of the narrated calibration video
 *   skipvideos=1   Continue button is active while videos play (piloting)
 *   duration=ms    picture duration (default 5000)
 *   headcheck=0    no head/face warnings at the red dot (face-lost time and distance are still recorded)
 *   audiocheck=0   skip the sound check at the start
 *   attempts=N     calibration attempts per round if validation fails (default 2)
 *   drift=0        record the gaze offset on the red dot but don't correct the picture's gaze (default: correct)
 *   fixation=ms    time the centre dot stays black before turning red (default 1000; 0 = no dot screen)
 *   minhalf=N      calibration passes if at least N% of gaze is on the correct half for BOTH the left and the right animals (default 80)
 *   timesync=0     skip the screen/camera timing check
 *   fullscreen=0   stay in a window
 *   save=local     download the data file instead of sending it to DataPipe
 *   expid=ID       DataPipe experiment ID (overrides DATAPIPE_EXPERIMENT_ID below)
 */

/* DataPipe (https://pipe.jspsych.org) sends the data to your Google Drive.
 * Leave it "" to download the file locally instead. */
const DATAPIPE_EXPERIMENT_ID = "NkwHLgr7HpTR";
const LIST_FILE = "lists/encoding_CB1.csv";
// Image buttons used after videos (and anywhere else ICONS is used).
const ICONS = {
  replay: `<svg viewBox="0 0 100 100" aria-hidden="true"><path d="M78 52a28 28 0 1 1-8.2-19.8" fill="none" stroke="#111" stroke-width="9" stroke-linecap="round"/><path d="M82 16v22H60" fill="none" stroke="#111" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  next: `<svg viewBox="0 0 100 100" aria-hidden="true"><path d="M8 36h46V14l38 36-38 36V64H8z" fill="#5b8ff9" stroke="#1d2d50" stroke-width="5" stroke-linejoin="round"/></svg>`,
};
const IMAGE_DIR = "Images/";
const VIDEOS = {
  intro: "videos/1_Intro.mp4",
  demo: "videos/2_EncDemo.mp4",
  endPractice: "videos/3_TYpractice.mp4",
  beginEncoding: "videos/4_BeginEnc.mp4",
  end: "videos/5_TYenc.mp4",
  calibration: "videos/calibration_instructions.mp4", // narrated; regenerate with tools/calibration-video
};

(async function () {
  "use strict";

  const q = new URLSearchParams(window.location.search);
  const flag = (k, d) => (q.has(k) ? !["0", "false", "no", "off"].includes(q.get(k).toLowerCase()) : d);
  const num = (k, d) => (Number.isFinite(parseFloat(q.get(k))) ? parseFloat(q.get(k)) : d);
  const CONFIG = {
    mouse: flag("mouse", false),
    debug: flag("debug", false),
    skipVideos: flag("skipvideos", false),
    audioCheck: flag("audiocheck", true), // "Click on the dog" at the start, to make sure they can hear the videos
    manual: flag("manual", true), // default: each animal waits for SPACE (participant, or researcher over Zoom); manual=0 = timed
    calVideo: flag("calvideo", true),
    timesync: flag("timesync", true),
    fullscreen: flag("fullscreen", true),
    imageMs: num("duration", 5000),
    fixationMs: num("fixation", 1000),
    minHalf: num("minhalf", 80), // calibration passes if this % of gaze is on the correct screen half, on the left AND on the right
    maxAttempts: Math.max(1, num("attempts", 2)), // calibration attempts per round before moving on
    headCheck: flag("headcheck", true), // warn at the red dot if the face is lost / head moved
    fakeFace: flag("fakeface", false), // testing only (with mouse=1): simulated camera frames, set window.__fakeFace
    driftCorrect: flag("drift", true), // use gaze on the red dot to correct the next picture's gaze (drift=0: record only)
    pipeId: q.get("expid") || DATAPIPE_EXPERIMENT_ID,
  };
  const USE_PIPE = !!CONFIG.pipeId && q.get("save") !== "local";
  const GAZE = CONFIG.mouse ? "mouse" : "saccade";
  const IMG_ID = "jspsych-image-keyboard-response-stimulus"; // the <img> the image plugin draws

  // Username: from ?pid=… if given, otherwise typed in on the first screen.
  const cleanName = (s) => String(s || "").trim().replace(/[^A-Za-z0-9_-]/g, "");
  let PID = cleanName(q.get("pid"));
  const STAMP = new Date().toISOString().replace(/[:.]/g, "-");
  // Unique per session, so DataPipe never rejects it. Empty until the username is known: the DataPipe
  // extension then asks again when the study ends.
  const filename = () => (PID ? `memory_encoding_et_${PID}_${STAMP}.json` : "");

  // ---------------------------------------------------------------- load the spreadsheet
  let rows;
  try {
    const res = await fetch(LIST_FILE);
    if (!res.ok) throw new Error(res.status + " " + res.statusText);
    rows = parseCSV(await res.text());
  } catch (e) {
    document.body.innerHTML = `<p style="padding:40px;font-family:sans-serif">Could not load ${LIST_FILE} (${e.message}).
      Open the experiment through a web server (GitHub Pages, or <code>python3 -m http.server</code>), not as a file.</p>`;
    return;
  }

  const extensions = [];
  if (!CONFIG.mouse) extensions.push({ type: jsPsychExtensionSaccade, params: { mode: "live" } });
  if (USE_PIPE) {
    // Streams each trial to DataPipe as it finishes; writes the complete file when the timeline ends.
    extensions.push({
      type: jsPsychExtensionPipe,
      params: {
        experiment_id: CONFIG.pipeId,
        filename,
        format: "json",
        // If DataPipe refuses the data (e.g. "data collection is not active"), don't lose it:
        // download a backup copy and ask the participant to send it to the researcher.
        on_save: (res) => {
          if (res && res.ok) return;
          const name = filename() || `memory_encoding_et_${STAMP}.json`;
          const download = () => jsPsych.data.get().localSave("json", name);
          try { download(); } catch (e) { console.error(e); }
          const d = jsPsych.getDisplayElement();
          d.innerHTML = `<div class="page center"><h2>Your data could not be sent automatically</h2>
            <p>A copy was downloaded to your computer: <code>${name}</code> (usually in your Downloads folder).</p>
            <p>Please send this file to the researcher. You can download it again below.</p>
            <p><button class="jspsych-btn" id="backup-dl">Download data again</button></p>
            <p class="note">Error from the server: HTTP ${res ? res.status : "?"} ${res && res.body ? String(typeof res.body === "string" ? res.body : JSON.stringify(res.body)).slice(0, 200) : ""}</p></div>`;
          d.querySelector("#backup-dl").onclick = download;
        },
      },
    });
  }
  const jsPsych = initJsPsych({ extensions });
  jsPsych.data.addProperties({
    list: LIST_FILE,
    gaze_source: GAZE,
    calibration_mode: CONFIG.manual ? "manual" : "auto",
    save_mode: USE_PIPE ? "datapipe" : "local",
    url_params: window.location.search,
  });

  rows = gorillaRandomise(rows, jsPsych.randomization.shuffle);
  const imagePath = (name) => IMAGE_DIR + name.replace(/\.jpe?g$/i, ".jpeg"); // sheet says .jpg, files are .jpeg
  const nEncoding = rows.filter((r) => r.display === "Encoding").length;
  const nBlocks = rows.filter((r) => r.display === "Break").length + 1;

  const pct = (v) => (v == null ? "n/a" : (100 * v).toFixed(1) + "% of screen diagonal");
  const page = (html, extraClass = "") => `<div class="page ${extraClass}">${html}</div>`;

  // ---------------------------------------------------------------- building blocks
  // opts.replayEndsTrial: the replay button ends the trial (response 0) so the caller can loop
  // something bigger (used after practice: replay = do the practice again).
  function video(key, label, opts = {}) {
    const w = () => Math.round(Math.min(window.innerWidth * 0.85, (window.innerHeight - 160) * (16 / 9)));
    return {
      timeline: [
        {
          type: jsPsychVideoButtonResponse,
          stimulus: [VIDEOS[key]],
          width: w,
          autoplay: true,
          controls: false,
          choices: ["watch again", "continue"],
          button_html: (choice, i) =>
            `<button class="jspsych-btn icon-btn" aria-label="${choice}" title="${choice}">${i === 0 ? ICONS.replay : ICONS.next}</button>`,
          response_allowed_while_playing: CONFIG.skipVideos,
          data: { phase: "video", video: key, video_label: label, video_file: VIDEOS[key] },
          // "Watch again" rewinds THIS video on the same screen (no new trial, so it can never
          // load a different file). Only the blue arrow ends the trial.
          on_load: () => {
            window.__replays = 0;
            if (opts.replayEndsTrial) return;
            const v = document.querySelector("#jspsych-video-button-response-stimulus");
            const btns = [...document.querySelectorAll(".icon-btn")];
            btns[0].addEventListener("click", (e) => {
              e.stopImmediatePropagation();
              e.preventDefault();
              window.__replays++;
              if (!CONFIG.skipVideos) btns.forEach((x) => (x.disabled = true));
              v.currentTime = 0;
              v.play();
            }, true);
            v.addEventListener("ended", () => btns.forEach((x) => (x.disabled = false)));
          },
          on_finish: (d) => { d.n_replays = window.__replays; },
        },
      ],
    };
  }

  // Central dot: black for CONFIG.fixationMs, then turns red; clicking the red dot shows the picture.
  // Clicks before it turns red are ignored (counted in early_clicks).
  const median = (a) => { const b = [...a].sort((x, y) => x - y); const m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };

  // ----- head monitor -----
  // SaccadeJS reports every camera frame: whether a face was found and the distance between the eyes
  // in the camera image (bigger = closer). We keep the last 30 s of frames. The reference distance
  // comes from the FIRST calibration round and then stays fixed, so sitting too far away during a later
  // calibration can't become the new normal. More than 20% off = the participant moved closer/farther.
  const HEAD = { checkMs: 1000, minFaceProp: 0.6, minRatio: 0.8, maxRatio: 1.25, goodForMs: 1000, helpMs: 30000 };
  const headFrames = [];
  let headBaseline = null, headStarted = false;
  let headDistanceOff = false; // "Continue anyway" was pressed: no distance checks until the next calibration round
  const headEnabled = () => !CONFIG.mouse || CONFIG.fakeFace;
  function startHeadMonitor() {
    if (headStarted || !headEnabled()) return;
    headStarted = true;
    const push = (face, iod) => {
      const t = performance.now();
      headFrames.push({ t, face, iod });
      while (headFrames.length && headFrames[0].t < t - 30000) headFrames.shift();
    };
    if (CONFIG.mouse) {
      window.__fakeFace = window.__fakeFace || { face: true, iod: 60 };
      setInterval(() => push(window.__fakeFace.face, window.__fakeFace.face ? window.__fakeFace.iod : null), 40);
    } else {
      jsPsych.extensions.saccade.getTracker().onFrame((f) =>
        push(!!f.faceFound, f.faceFound && f.quality ? f.quality.interocularDistance : null));
    }
  }
  function headStats(t0, t1 = performance.now()) {
    const w = headFrames.filter((f) => f.t >= t0 && f.t <= t1);
    if (!w.length) return { n: 0, faceProp: null, iod: null, ratio: null };
    const iods = w.map((f) => f.iod).filter(Number.isFinite);
    const iod = iods.length ? median(iods) : null;
    const pct = (a, q) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.max(0, Math.round(q * (b.length - 1))))]; };
    const rLo = iods.length && headBaseline ? pct(iods, 0.05) / headBaseline : null; // 5th/95th percentile: ignores single-frame glitches
    const rHi = iods.length && headBaseline ? pct(iods, 0.95) / headBaseline : null;
    return { n: w.length, faceProp: w.filter((f) => f.face).length / w.length, iod, ratio: iod && headBaseline ? iod / headBaseline : null, rLo, rHi };
  }
  function headProblem(st) {
    if (!st.n) return null; // no frames: can't tell
    if (st.faceProp < HEAD.minFaceProp) return "face not found";
    if (headDistanceOff) return null;
    if (st.ratio != null && st.ratio > HEAD.maxRatio) return "too close";
    if (st.ratio != null && st.ratio < HEAD.minRatio) return "too far";
    return null;
  }
  // Pause screen: large camera view until the face is visible at the right distance for goodForMs.
  // After helpMs it also offers "Continue anyway", so a session can never get stuck here.
  function headPause(problem, done) {
    const box = document.createElement("div");
    box.className = "head-warning";
    // Gentle, simple wording (written for participants with Down syndrome).
    const msg = (p) => p === "too close" ? "You are a little close. 🙂<br>Please sit back a bit, like before."
      : p === "too far" ? "You are a little far away. 🙂<br>Please come a bit closer, like before."
      : "Where did you go? 🙂<br>Please look at the screen so the camera can see you.";
    box.innerHTML = `<div class="friends">🐰</div><h2>Let's get comfy again</h2><p class="hw-msg">${msg(problem)}</p>
      <p class="hw-note">You are doing great! We will keep going in a moment.</p>
      <div class="hw-help" style="display:none"><p>Please ask the researcher for help.</p>
        <button type="button" class="jspsych-btn">Continue anyway</button></div>`;
    jsPsych.getDisplayElement().appendChild(box);
    const ext = CONFIG.mouse ? null : jsPsych.extensions.saccade;
    if (ext) { ext.showVideo(); document.body.classList.add("show-camera-big"); }
    const tw = performance.now();
    let current = problem;
    const finish = (override) => {
      clearInterval(poll);
      clearTimeout(help);
      if (override && current !== "face not found") headDistanceOff = true;
      if (ext) { ext.hideVideo(); document.body.classList.remove("show-camera-big"); }
      box.remove();
      done({ head_warning: true, head_problem: problem, head_warning_ms: Math.round(performance.now() - tw), head_override: override });
    };
    const poll = setInterval(() => {
      const now = performance.now();
      const p = headProblem(headStats(now - HEAD.goodForMs, now));
      if (p) { current = p; box.querySelector(".hw-msg").innerHTML = msg(p); return; }
      if (now - tw >= HEAD.goodForMs) finish(false);
    }, 200);
    const help = setTimeout(() => { box.querySelector(".hw-help").style.display = ""; }, HEAD.helpMs);
    box.querySelector("button").addEventListener("click", () => finish(true));
  }
  // Runs before every calibration attempt: calibration starts only once the participant is in position.
  // Round 1 sets the reference distance, so there only the face is checked.
  function headGate(round, attempt) {
    return {
      timeline: [{
        type: jsPsychHtmlKeyboardResponse,
        stimulus: "",
        choices: "NO_KEYS",
        trial_duration: null,
        data: { phase: "head_check", calibration_round: round, attempt },
        on_load: () => {
          startHeadMonitor();
          if (round === 1) headBaseline = null;
          if (attempt === 1) headDistanceOff = false;
          const none = { head_warning: false, head_problem: null, head_warning_ms: 0, head_override: false };
          const check = () => {
            const now = performance.now();
            const st = headStats(now - HEAD.checkMs, now);
            const done = (res) => jsPsych.finishTrial({ ...res, head_distance_ratio: headStats(performance.now() - HEAD.checkMs).ratio });
            const problem = headProblem(st);
            if (problem) headPause(problem, done); else done(none);
          };
          // Give the camera a moment if the monitor has only just started.
          setTimeout(check, headStats(performance.now() - HEAD.checkMs).n ? 0 : HEAD.checkMs);
        },
      }],
      conditional_function: () => CONFIG.headCheck && headEnabled(),
    };
  }

  // ----- drift correction -----
  // Participants look at the red dot when they click it. The median gaze in the DRIFT_WINDOW ms before
  // the click, minus the dot's centre, is the tracker's current offset; it is subtracted from the next
  // picture's gaze. Skipped (no correction) if there are too few samples, the gaze was not steady, or
  // the offset is implausibly large (then they probably weren't looking at the dot).
  const DRIFT = { windowMs: 500, minSamples: 4, maxSpread: 0.05, maxOffset: 0.15 }; // spread/offset: x viewport diagonal
  function driftFromDot(samples, clickT, cx, cy) {
    const diag = Math.hypot(window.innerWidth, window.innerHeight);
    const w = (samples || []).filter((s) => s.t >= clickT - DRIFT.windowMs && s.t <= clickT && Number.isFinite(s.x) && Number.isFinite(s.y));
    const out = { drift_n_samples: w.length, drift_offset_x: null, drift_offset_y: null, drift_offset_px: null, drift_spread_px: null, drift_ok: false, drift_reason: null };
    if (w.length < DRIFT.minSamples) { out.drift_reason = "too few samples"; return out; }
    const mx = median(w.map((s) => s.x)), my = median(w.map((s) => s.y));
    const spread = median(w.map((s) => Math.hypot(s.x - mx, s.y - my)));
    Object.assign(out, { drift_offset_x: Math.round(mx - cx), drift_offset_y: Math.round(my - cy), drift_offset_px: Math.round(Math.hypot(mx - cx, my - cy)), drift_spread_px: Math.round(spread) });
    if (spread > DRIFT.maxSpread * diag) out.drift_reason = "gaze not steady";
    else if (out.drift_offset_px > DRIFT.maxOffset * diag) out.drift_reason = "offset too large";
    else out.drift_ok = true;
    return out;
  }
  let lastDrift = null; // from the dot just before the current picture

  // ----- picture cache -----
  // Decoded <img> objects kept in memory for the whole session, so a picture appears the moment its
  // trial starts. (The browser's normal cache expires after 10 minutes on GitHub Pages, and then each
  // picture would be fetched again and show up late.)
  const imgCache = {};
  const cacheImage = (url) => {
    if (!imgCache[url]) {
      const im = new Image();
      im.src = url;
      imgCache[url] = { im, ready: im.decode().then(() => true, () => false) };
    }
    return imgCache[url];
  };

  const fixation = (phase, r) => ({
    type: jsPsychHtmlKeyboardResponse,
    stimulus: `<div class="dot-instr">Please click on the red dot.</div>
      <div id="fix-dot" class="fix-dot" role="button" aria-label="dot"></div>`,
    choices: "NO_KEYS",
    trial_duration: null,
    data: { phase: phase + "_fixation", black_ms: CONFIG.fixationMs },
    // Gaze is recorded on the dot (encoding only; practice comes before calibration).
    extensions: phase === "encoding" && !CONFIG.mouse ? [{ type: jsPsychExtensionSaccade, params: { targets: ["#fix-dot"] } }] : [],
    on_start: () => { lastDrift = null; },
    on_load: () => {
      if (phase === "encoding" && CONFIG.mouse) {
        const t00 = performance.now();
        const ms = (window.__dotMouse = []);
        window.__dotMouseHandler = (e) => ms.push({ x: e.clientX, y: e.clientY, t: Math.round(performance.now() - t00) });
        window.addEventListener("pointermove", window.__dotMouseHandler);
      }
      const dot = document.getElementById("fix-dot");
      const instr = document.querySelector(".dot-instr");
      const tLoad = performance.now();
      let t0 = null, redAt = null, early = 0, timer = null;
      const head = { head_warning: false, head_problem: null, head_warning_ms: 0, head_override: false };
      const next = r ? cacheImage(imagePath(r.Composite_Image)) : null;
      let imgWait = 0;
      const startDot = () => {
        t0 = performance.now();
        const minTime = new Promise((res) => { timer = setTimeout(res, CONFIG.fixationMs); });
        // The dot turns red when the black time is over AND the next picture is ready to show.
        Promise.all([minTime, next ? next.ready : true]).then(() => {
          if (!document.body.contains(dot)) return;
          imgWait = Math.max(0, Math.round(performance.now() - t0 - CONFIG.fixationMs));
          dot.classList.add("red");
          redAt = performance.now();
        });
      };
      dot.addEventListener("pointerdown", (e) => {
        if (redAt === null) { early++; return; }
        clearTimeout(timer);
        const now = performance.now();
        jsPsych.finishTrial({
          rt: Math.round(now - redAt),               // from turning red to click
          time_to_click_ms: Math.round(now - t0),     // from dot onset to click
          click_t_trial: Math.round(now - tLoad),     // from trial start to click (for drift correction)
          early_clicks: early,
          click_x: Math.round(e.clientX),
          click_y: Math.round(e.clientY),
          image_wait_ms: imgWait, // extra time the dot stayed black while the next picture was loading
          ...head,
        });
      });
      // Head check: was the face visible, at the round 1 distance, in the last second?
      const problem = phase === "encoding" && CONFIG.headCheck && headEnabled() ? headProblem(headStats(tLoad - HEAD.checkMs, tLoad)) : null;
      if (!problem) return startDot();
      dot.style.display = "none";
      instr.style.display = "none";
      headPause(problem, (res) => {
        Object.assign(head, res);
        dot.style.display = "";
        instr.style.display = "";
        startDot();
      });
    },
    on_finish: (data) => {
      if (phase !== "encoding") return;
      let g;
      if (CONFIG.mouse) { window.removeEventListener("pointermove", window.__dotMouseHandler); g = window.__dotMouse; }
      else g = data.saccade_data;
      data.dot_gaze = g || [];
      const cx = window.innerWidth / 2, cy = window.innerHeight / 2;
      Object.assign(data, driftFromDot(g, data.click_t_trial, cx, cy));
      lastDrift = data;
    },
  });

  const itemData = (r) => ({
    background: r.Background,
    object: r.Object,
    composite_image: imagePath(r.Composite_Image),
    condition: r.Condition,
    emotion: (r.Condition || "").split("-")[0],
    object_side: (r.Condition || "").split("-")[1],
    stimulus_status: r.stimulus_status,
  });

  let encodingCount = 0;
  let practiceCount = 0;
  let practiceRound = 0;
  const practiceTrials = [];
  let block = 1;

  function pictureTrial(r, phase) {
    const record = phase === "encoding" && !CONFIG.mouse;
    return {
      // The picture is shown by inserting the already-decoded <img> from the memory cache, so it is
      // on screen in the trial's first frame. (The image plugin made a fresh <img> each time, which
      // appeared 40-330 ms late.) The box has the picture's exact size from the start, so its position
      // on screen is right even if it is measured before the picture is drawn.
      type: jsPsychHtmlKeyboardResponse,
      stimulus: () => {
        const im = cacheImage(imagePath(r.Composite_Image)).im;
        const nw = im.naturalWidth || 700, nh = im.naturalHeight || 550;
        const h = Math.round(window.innerHeight * 0.8), w = Math.round((h * nw) / nh);
        return `<div id="${IMG_ID}" style="width:${w}px;height:${h}px;margin:0 auto"></div>`;
      },
      choices: "NO_KEYS",
      trial_duration: CONFIG.imageMs,
      // SaccadeJS records gaze for the whole 5 s and the picture's position on screen (saccade_targets).
      extensions: record ? [{ type: jsPsychExtensionSaccade, params: { targets: [`#${IMG_ID}`] } }] : [],
      data: { phase, ...itemData(r) },
      on_start: () => { window.__picStart = performance.now(); },
      on_load: () => {
        if (!CONFIG.mouse) document.body.classList.add("hide-cursor");
        const el = document.getElementById(IMG_ID);
        const tl = performance.now();
        const c = cacheImage(imagePath(r.Composite_Image));
        const im = c.im;
        im.style.cssText = "width:100%;height:100%;display:block";
        const b = el.getBoundingClientRect();
        window.__imgRect = { x: b.x, y: b.y, width: b.width, height: b.height, top: b.top, bottom: b.bottom, left: b.left, right: b.right };
        window.__imgOK = im.complete && im.naturalWidth > 0;
        // picture_onset_ms: ms from trial start to the first screen frame that shows the picture.
        window.__picOnset = null;
        const show = () => {
          el.appendChild(im);
          requestAnimationFrame((ts) => { window.__picOnset = Math.max(0, Math.round(ts - window.__picStart)); });
        };
        if (window.__imgOK) {
          show();
          window.__imgDelay = 0;
        } else {
          console.warn("Picture not ready when shown:", r.Composite_Image);
          window.__imgDelay = null;
          c.ready.then(() => {
            if (!document.body.contains(el)) return;
            show();
            window.__imgDelay = Math.round(performance.now() - tl);
          });
        }
        if (phase === "encoding" && CONFIG.mouse) {
          const t0 = performance.now();
          const samples = (window.__mouseSamples = []);
          window.__mouseHandler = (e) => samples.push({ x: e.clientX, y: e.clientY, t: Math.round(performance.now() - t0) });
          window.addEventListener("pointermove", window.__mouseHandler);
        }
      },
      on_finish: (data) => {
        document.body.classList.remove("hide-cursor");
        data.image_loaded = window.__imgOK; // false = the picture had not loaded when the trial started
        data.image_onset_delay_ms = window.__imgDelay; // ms until it appeared (null = never during the trial)
        data.picture_onset_ms = window.__picOnset; // ms from trial start to the first frame showing the picture
        if (phase === "practice") {
          data.practice_trial = ++practiceCount;
          data.practice_round = practiceRound;
          return;
        }
        data.block = block;
        data.encoding_trial = ++encodingCount;
        if (headEnabled()) {
          const hs = headStats(window.__picStart);
          data.face_found_prop = hs.faceProp;       // share of camera frames with a face during the picture
          data.head_distance_ratio = hs.ratio;      // eye distance / round 1 reference (>1 closer, <1 farther)
          data.head_distance_ratio_min = hs.rLo;    // 5th percentile during the picture
          data.head_distance_ratio_max = hs.rHi;    // 95th percentile during the picture
          data.head_moved =
            (hs.faceProp != null && hs.faceProp < HEAD.minFaceProp) ||
            (hs.rLo != null && hs.rLo < HEAD.minRatio) ||
            (hs.rHi != null && hs.rHi > HEAD.maxRatio);
        }
        if (CONFIG.mouse) {
          window.removeEventListener("pointermove", window.__mouseHandler);
          data.gaze_data = window.__mouseSamples;
        } else {
          data.gaze_data = data.saccade_data;
        }
        const st = data.saccade_targets && data.saccade_targets[`#${IMG_ID}`];
        data.image_rect = st && st.width > 0 ? st : window.__imgRect; // SaccadeJS measures at trial start; if 0 wide, use the size after loading
        const R = data.image_rect;
        // Drift correction from the red dot just before this picture.
        const raw = data.gaze_data || [];
        const d = lastDrift;
        data.drift_ok = d ? d.drift_ok : false;
        data.drift_offset_x = d ? d.drift_offset_x : null;
        data.drift_offset_y = d ? d.drift_offset_y : null;
        data.drift_applied = !!(CONFIG.driftCorrect && d && d.drift_ok);
        const g = data.drift_applied ? raw.map((s) => ({ ...s, x: s.x - d.drift_offset_x, y: s.y - d.drift_offset_y })) : raw;
        if (data.drift_applied) {
          data.gaze_data_raw = raw;
          data.gaze_data = g;
          // Uncorrected versions of the key measures, for comparison.
          const on0 = window.__picOnset || 0;
          const rawOn = on0 > 0 ? raw.filter((s2) => s2.t >= on0).map((s2) => ({ ...s2, t: s2.t - on0 })) : raw;
          const rs = GazeMeasures.sideStats(rawOn, window.innerWidth, window.innerHeight, CONFIG.imageMs - on0, data.object_side);
          data.prop_left_raw = rs.prop_left;
          data.prop_object_side_raw = rs.prop_object_side;
        }
        data.n_gaze_samples = g.length;
        data.prop_on_image = R && g.length ? g.filter((s) => s.x >= R.left && s.x <= R.right && s.y >= R.top && s.y <= R.bottom).length / g.length : null;
        // Left/right screen-half ROIs: looking time per side, also relative to the object's side.
        // Left/right measures count from the moment the picture was on screen (picture_onset_ms),
        // so time before a late picture appeared is not counted as looking.
        const on = data.picture_onset_ms || 0;
        const gOn = on > 0 ? g.filter((s2) => s2.t >= on).map((s2) => ({ ...s2, t: s2.t - on })) : g;
        Object.assign(data, GazeMeasures.sideStats(gOn, window.innerWidth, window.innerHeight, CONFIG.imageMs - on, data.object_side));
      },
    };
  }

  function interestTrial(r, phase) {
    return {
      type: jsPsychHtmlButtonResponse,
      stimulus: `<p class="interest-q">Would you be interested in learning more about this picture?</p>`,
      choices: ["yes", "no"],
      button_html: (choice) =>
        `<button class="jspsych-btn thumb-btn" aria-label="${choice}"><span class="thumb">${choice === "yes" ? "👍" : "👎"}</span></button>`,
      data: { phase: phase + "_interest", ...itemData(r) },
      on_finish: (data) => {
        data.interest = data.response === 0 ? "yes" : "no";
        if (phase === "encoding") {
          data.block = block;
          data.encoding_trial = encodingCount;
          // Also store the answer on the picture's own row, so one row has gaze + interest.
          const pic = jsPsych.data.get().filter({ phase: "encoding", encoding_trial: encodingCount }).values()[0];
          if (pic) {
            pic.interest = data.interest;
            pic.interest_rt = data.rt;
          }
        } else { data.practice_trial = practiceCount; data.practice_round = practiceRound; }
      },
    };
  }

  // ----- eye tracking: setup, calibration, validation -----
  const animalBase = {
    type: jsPsychAnimalCalibration, gaze_source: GAZE, show_gaze: CONFIG.debug, manual_advance: CONFIG.manual,
    on_start: (trial) => { startHeadMonitor(); window.__calStart = performance.now(); },
    on_finish: (data) => {
      if (data.phase !== "calibration") return;
      saveCalibration(data);
      if (!headEnabled()) return;
      const hs = headStats(window.__calStart);
      if (data.calibration_round === 1 && hs.iod) headBaseline = hs.iod; // the reference for the whole session
      data.head_baseline_iod = hs.iod; // eye distance during this calibration
      data.head_reference_iod = headBaseline;
      data.head_distance_ratio = hs.iod && headBaseline ? hs.iod / headBaseline : null;
      data.head_distance_ok = !["too close", "too far"].includes(headProblem({ ...hs, ratio: data.head_distance_ratio }));
      data.face_found_prop = hs.faceProp;
    },
  };
  // Keep each try's calibration, so the better one can be used afterwards.
  const savedCalibrations = {};
  const calKey = (round, attempt) => round + "." + attempt;
  const saveCalibration = (data) => {
    const ext = jsPsych.extensions.saccade;
    if (ext) savedCalibrations[calKey(data.calibration_round, data.attempt)] = ext.getCalibrationPoints();
  };
  // Put an earlier try back into the tracker: same gaze samples, fitted the same way.
  const restoreCalibration = (round, attempt) => {
    const ext = jsPsych.extensions.saccade;
    const pts = savedCalibrations[calKey(round, attempt)];
    if (!ext || !pts || !pts.length) return false;
    const tracker = ext.getTracker();
    tracker.clearCalibration();
    for (const p of pts) tracker.addCalibrationPoint(p.target, p.embeddings, p.weights);
    tracker.fitCalibration();
    return true;
  };
  // Wording that depends on who paces the calibration.
  const untilGone = CONFIG.manual
    ? ", press the <strong>SPACE bar</strong>, and keep looking until the animal disappears"
    : " until it disappears";
  const researcherNote = CONFIG.manual
    ? `<p class="note"><strong>Each animal waits for you.</strong> When you are looking right at its red dot, press the
       <strong>SPACE bar</strong>. Keep looking until the animal disappears. (If a researcher is with you on Zoom, they may press it for you.)</p>`
    : "";
  let calibrationRound = 0;

  // Calibrate + validate; if validation fails, try again, up to CONFIG.maxAttempts attempts in total.
  // Then the better try is used and the study goes on (the data show every try and which one was used).
  const triesOf = (round) => {
    const rows = (phase) => jsPsych.data.get().filter({ phase, calibration_round: round }).values();
    return rows("validation").map((v) => {
      const c = rows("calibration").find((r) => r.attempt === v.attempt);
      const l = v.percent_correct_left, r = v.percent_correct_right;
      return {
        v, c, attempt: v.attempt,
        score: l == null || r == null ? -1 : Math.min(l, r), // the worse side decides
        inPlace: !(CONFIG.headCheck && c && c.head_distance_ok === false), // didn't move away while calibrating
      };
    });
  };
  const failedValidation = (round) => {
    const t = triesOf(round).pop();
    return !t || !t.inPlace || t.score < CONFIG.minHalf;
  };
  const betterTry = (a, b) => // true if b is better than a
    a.inPlace !== b.inPlace ? b.inPlace
      : a.score !== b.score ? b.score > a.score
        : (b.v.median_error_width ?? Infinity) < (a.v.median_error_width ?? Infinity);
  // Ends every calibration round: use the better try.
  const chooseCalibration = (round) => ({
    type: jsPsychHtmlKeyboardResponse,
    stimulus: "",
    choices: "NO_KEYS",
    trial_duration: 0,
    data: { phase: "calibration_choice", calibration_round: round },
    on_finish: (data) => {
      const tries = triesOf(round);
      if (!tries.length) return;
      const best = tries.reduce((a, b) => (betterTry(a, b) ? b : a));
      const isLast = best === tries[tries.length - 1];
      let used = best;
      data.calibration_restored = false;
      if (!isLast && jsPsych.extensions.saccade) { // no tracker in mouse mode
        data.calibration_restored = restoreCalibration(round, best.attempt);
        if (!data.calibration_restored) used = tries[tries.length - 1]; // could not go back: the last try stays in use
      }
      tries.forEach((t) => { t.v.calibration_used = t === used; });
      data.attempt_used = used.attempt;
      data.n_attempts = tries.length;
      data.percent_correct_left = used.v.percent_correct_left;
      data.percent_correct_right = used.v.percent_correct_right;
      data.calibration_passed = used.inPlace && used.score >= CONFIG.minHalf;
      // The distance to compare with for the rest of the session belongs to the try that is used.
      if (round === 1 && used.c && used.c.head_baseline_iod) headBaseline = used.c.head_baseline_iod;
    },
  });
  function calibrationAttempts(round) {
    const steps = [
      headGate(round, 1),
      { ...animalBase, mode: "calibrate", data: { phase: "calibration", calibration_round: round, attempt: 1 } },
      { ...animalBase, mode: "validate", data: { phase: "validation", calibration_round: round, attempt: 1 } },
    ];
    const nTries = CONFIG.mouse && !q.has("attempts") ? 1 : CONFIG.maxAttempts; // mouse testing: no retries unless attempts= is given
    for (let attempt = 2; attempt <= nTries; attempt++) {
      steps.push({
        timeline: [
          {
            type: jsPsychHtmlButtonResponse,
            stimulus: page(`
              <div class="friends">🐶🐱</div>
              <h2>Let's do the animals again!</h2>
              <p>You are doing great. The computer just needs one more look. These things help:</p>
              <ul class="checklist">
                <li>💡 Light on your face (no bright window behind you)</li>
                <li>📏 About an arm's length from the screen, face in the middle</li>
                <li>👀 Keep your eyes on the red dot${untilGone}</li>
                <li>🧍 Keep your head still. Move only your eyes.</li>
              </ul>`, "center"),
            choices: ["Try again"],
            data: { phase: "calibration_retry_intro", calibration_round: round, attempt },
          },
          headGate(round, attempt),
          { ...animalBase, mode: "calibrate", data: { phase: "calibration", calibration_round: round, attempt } },
          { ...animalBase, mode: "validate", data: { phase: "validation", calibration_round: round, attempt } },
        ],
        conditional_function: () => failedValidation(round),
      });
    }
    steps.push(chooseCalibration(round));
    return steps;
  }

  function calibrationBlock() {
    calibrationRound++;
    const round = calibrationRound;
    const steps = [];
    steps.push(refullscreen("calibration " + round));
    if (round > 1) {
      steps.push({
        type: jsPsychHtmlButtonResponse,
        stimulus: page(`
          <div class="friends">🐰🐸🦉</div>
          <h2>Quick re-calibration</h2>
          <p>The animals are back. Same as before:</p>
          <ol class="big-steps">
            <li>Sit the same way as before: centered, about an arm's length from the screen.</li>
            <li>Look at the <span class="red-dot"></span> <strong>red dot</strong> on each animal${untilGone}.</li>
            <li>Move <strong>only your eyes</strong>. Keep your head still.</li>
          </ol>${researcherNote}`, "center"),
        choices: ["Start"],
        data: { phase: "recalibration_reminder", calibration_round: round },
      });
    }
    steps.push(...calibrationAttempts(round));
    return { timeline: steps };
  }

  // Sound check: a voice says "Click on the dog" (or apple / car) and they click the matching picture.
  // The word is not written on the screen, so a correct click means they heard it. Repeats with another
  // word until correct; after 2 wrong answers, "I can't hear it" twice, or a sound that won't play,
  // it also offers help and "Continue anyway", so nobody gets stuck.
  function audioCheck() {
    const ITEMS = { dog: "🐶", apple: "🍎", car: "🚗" };
    const words = jsPsych.randomization.shuffle(Object.keys(ITEMS));
    const sounds = Object.fromEntries(words.map((w) => {
      const a = new Audio(`audio/hear_${w}.m4a`);
      a.preload = "auto";
      return [w, a];
    }));
    let attempt = 0, misses = 0, done = false;
    return {
      timeline: [{
        type: jsPsychHtmlButtonResponse,
        stimulus: () => page(`<div class="friends">🔊</div>
          <h2>${attempt === 0 ? "Let's check your sound" : "Let's try one more time"}</h2>
          <p>${attempt === 0 ? "" : "Please turn your sound up. "}Press <strong>Play</strong> and listen. Then click the picture you hear.</p>
          <p><button type="button" class="jspsych-btn" id="ac-play">▶ Play</button></p>
          <p id="ac-status" class="note" style="display:none"></p>`, "center"),
        choices: () => jsPsych.randomization.shuffle(Object.keys(ITEMS)),
        button_html: (w) => `<button class="jspsych-btn thumb-btn" data-word="${w}" aria-label="${w}" disabled><span class="thumb">${ITEMS[w]}</span></button>`,
        data: { phase: "audio_check" },
        on_load: () => {
          const target = words[attempt % words.length];
          const sound = sounds[target];
          const info = (window.__audioCheck = { target, plays: 0, error: null, answer: null });
          const root = jsPsych.getDisplayElement();
          const play = root.querySelector("#ac-play"), status = root.querySelector("#ac-status");
          const pics = [...root.querySelectorAll(".thumb-btn")];
          const finish = (answer) => { info.answer = answer; sound.pause(); jsPsych.finishTrial({ rt: Math.round(performance.now() - t0) }); };
          const t0 = performance.now();
          const extra = document.createElement("p");
          extra.innerHTML = `<button type="button" class="jspsych-btn exit-btn" id="ac-cant" style="display:none">I can't hear it</button>
            <button type="button" class="jspsych-btn exit-btn" id="ac-skip" style="display:none">Continue anyway</button>`;
          root.appendChild(extra);
          const cant = extra.querySelector("#ac-cant"), skip = extra.querySelector("#ac-skip");
          const offerHelp = (text) => { status.style.display = ""; status.textContent = text; skip.style.display = ""; };
          if (misses >= 2) offerHelp("Please ask the researcher for help with the sound.");
          play.addEventListener("click", async () => {
            play.disabled = true;
            try {
              sound.currentTime = 0;
              await sound.play();
              info.plays++;
              play.textContent = "▶ Play again";
              cant.style.display = "";
              pics.forEach((b) => (b.disabled = false));
            } catch (e) {
              info.error = String((e && e.name) || e);
              offerHelp("The sound could not be played. Please ask the researcher for help.");
            }
            play.disabled = false;
          });
          // Use our own finish, so the data say what was clicked.
          pics.forEach((b) => b.addEventListener("click", (e) => { e.stopImmediatePropagation(); finish(b.dataset.word); }, true));
          cant.addEventListener("click", () => finish("cannot hear"));
          skip.addEventListener("click", () => finish("continue anyway"));
        },
        on_finish: (data) => {
          const i = window.__audioCheck;
          attempt++;
          Object.assign(data, { attempt, target: i.target, answer: i.answer, correct: i.answer === i.target, n_plays: i.plays, audio_error: i.error });
          if (!data.correct) misses++;
          done = data.correct || i.answer === "continue anyway";
          jsPsych.data.addProperties({ audio_check_passed: data.correct });
        },
      }],
      loop_function: () => !done,
    };
  }

  function cameraPermission() {
    return {
      type: jsPsychHtmlButtonResponse,
      stimulus: page(`<div class="friends">📷</div>
        <h2>Please allow the camera</h2>
        <p>This study uses your webcam to see where you are looking on the screen.
        <strong>No video is recorded or sent anywhere</strong>; only the gaze positions are saved.</p>
        <p>Click the button below. Your browser will ask to use the camera: please click <strong>Allow</strong>.</p>
        <p id="cam-status" class="note" style="display:none"></p>`, "center"),
      choices: ["Allow camera"],
      data: { phase: "camera_permission" },
      on_load: () => {
        const btn = document.querySelector("#jspsych-html-button-response-btngroup button");
        const status = document.getElementById("cam-status");
        btn.addEventListener("click", async (e) => {
          e.stopImmediatePropagation();
          btn.disabled = true;
          try {
            const stream = await navigator.mediaDevices.getUserMedia({ video: true });
            stream.getTracks().forEach((t) => t.stop());
            jsPsych.finishTrial({ camera_allowed: true });
          } catch (err) {
            btn.disabled = false;
            btn.textContent = "Try again";
            status.style.display = "";
            status.innerHTML = err && err.name === "NotAllowedError"
              ? "The camera was blocked. Click the camera icon in the address bar, choose <strong>Allow</strong>, then click <strong>Try again</strong>."
              : "We could not start the camera (" + (err && err.name) + "). Check that it is connected and not used by another program (e.g. Zoom video), then click <strong>Try again</strong>.";
          }
        }, true);
      },
    };
  }

  // If the participant has left full screen (Esc, a pop-up, switching windows), ask them to go back.
  function refullscreen(label) {
    return {
      timeline: [{
        type: jsPsychFullscreen,
        fullscreen_mode: true,
        message: page(`<div class="friends">🖥️</div><h2>Back to full screen</h2><p>Please click the button to go back to full screen.</p>`, "center"),
        button_label: "Full screen",
        data: { phase: "fullscreen_reenter", at: label },
      }],
      conditional_function: () => CONFIG.fullscreen && !document.fullscreenElement,
    };
  }

  function etSetup() {
    const t = [
      {
        type: jsPsychHtmlButtonResponse,
        stimulus: page(`
          <p class="kicker">Eye tracking</p>
          <h1>Using your webcam to follow your eyes</h1>
          <p>In the next part, your webcam will estimate <strong>where on the screen you are looking</strong>.</p>
          <ul class="checklist">
            <li>🔒 The video stays on your computer. It is <strong>never recorded, saved or sent</strong> anywhere. Only the estimated screen positions are saved.</li>
            <li>📷 Your browser will ask to use the camera. Please click <strong>Allow</strong>.</li>
            <li>💻 Use a laptop or desktop computer (Chrome or Edge work best).</li>
          </ul>`),
        choices: ["Continue"],
        data: { phase: "et_instructions" },
      },
    ];
    if (!CONFIG.mouse) {
      t.push({
        type: jsPsychSaccadePreview,
        instructions: `<h2>Camera check</h2>
          <p>Move so that your <strong>face is in the middle</strong> of the picture and <strong>both eyes</strong> are clearly visible in the strip below it.</p>
          <p>Then press <strong>Ready</strong>.</p>`,
        button_text: "Ready",
        face_timeout: 60000,
        show_diagnostics: CONFIG.debug,
        data: { phase: "camera_check" },
      });
      if (CONFIG.timesync) {
        t.push({
          type: jsPsychSaccadeTimeSync,
          instructions: page(`<h2>Timing check (about 15 seconds)</h2>
            <p>The screen will switch between <strong>black and white</strong> about once a second.
            This measures the small delay between your screen and your camera.</p>
            <p>Just keep facing the screen. You don't need to do anything.</p>`),
          button_text: "Start",
          data: { phase: "timesync" },
        });
      }
    }
    t.push(refullscreen("after camera setup"));
    return { timeline: t };
  }

  // Calibration instructions: one idea per page, with a moving example.
  const calibrationInstructions = {
    type: jsPsychInstructions,
    show_clickable_nav: true,
    button_label_previous: "Back",
    button_label_next: "Next",
    data: { phase: "calibration_instructions" },
    pages: [
      page(`
        <p class="kicker">Calibration · step 1 of 4</p>
        <h1>Teaching the computer where you look</h1>
        <p>Before the pictures, the computer needs to learn what your eyes look like when you look at
        different places on the screen. This is called <strong>calibration</strong>.</p>
        <p>It takes about <strong>1 minute</strong>. All you have to do is <strong>look at animals</strong>.</p>`),
      page(`
        <p class="kicker">Calibration · step 2 of 4</p>
        <h1>Get comfortable first</h1>
        <ul class="checklist">
          <li>📏 Sit about an <strong>arm's length</strong> from the screen.</li>
          <li>🙂 Keep your face in the <strong>middle</strong> of the screen, looking straight ahead.</li>
          <li>💡 Make sure your face is <strong>well lit</strong>, with no bright window behind you.</li>
          <li>🪑 Find a position you can <strong>hold still</strong> for the rest of the study.</li>
        </ul>`),
      page(`
        <p class="kicker">Calibration · step 3 of 4</p>
        <h1>Look at the red dot on each animal</h1>
        <div class="cal-demo" aria-hidden="true">
          <span class="cal-demo-animal">🐸<span class="red-dot"></span></span>
        </div>
        <p>Animals will pop up <strong>one at a time</strong> in different places on the screen.</p>
        <p><strong>Look right at the <span class="red-dot"></span> red dot</strong> in the middle of each animal and
        <strong>keep looking at it${untilGone}</strong>. Then look for the next one.</p>${researcherNote}`, "center"),
      page(`
        <p class="kicker">Calibration · step 4 of 4</p>
        <h1>A few simple rules</h1>
        <div class="dodont">
          <div><h3>✅ Do</h3><ul>
            <li>Move <strong>only your eyes</strong></li>
            <li>Keep looking at the red dot${untilGone}</li>
            <li>Keep your head still</li>
          </ul></div>
          <div><h3>❌ Don't</h3><ul>
            <li>Move your head or lean in</li>
            <li>${CONFIG.manual ? "Press SPACE before you are looking at the dot" : "Click or press keys (it moves on by itself)"}</li>
            <li>Look away or talk</li>
          </ul></div>
        </div>
        <p>After the first set of animals, a few more will appear to <strong>check</strong> the calibration. Do exactly the same thing.
        If the check is not accurate enough, you will repeat it once.</p>
        <p><strong>Press Next when you are ready to start.</strong></p>`),
    ],
  };

  // ---------------------------------------------------------------- build the timeline from the sheet
  const timeline = [];
  const allImages = [...new Set(rows.filter((r) => r.Composite_Image).map((r) => imagePath(r.Composite_Image)))];

  timeline.push({
    type: jsPsychPreload,
    images: allImages,
    video: Object.values(VIDEOS),
    show_progress_bar: true,
    message: "<p>Loading the study… this can take a minute.</p>",
    data: { phase: "preload" },
    on_finish: (data) => {
      allImages.forEach(cacheImage);
      data.user_agent = navigator.userAgent; // browser + OS, to check browser-specific problems
      data.screen_size = `${screen.width}x${screen.height}`;
      data.device_pixel_ratio = window.devicePixelRatio;
    },
  });

  const setUsername = (name) => {
    PID = name;
    jsPsych.data.addProperties({ participant_id: PID, username: PID }); // also added to rows already recorded
  };
  if (PID) {
    setUsername(PID);
  } else {
    let attempt = 0;
    timeline.push({
      timeline: [
        {
          type: jsPsychSurveyText,
          preamble: () =>
            page(`<h2>Please enter your username</h2>
              <p>Use the username you were given for this study.</p>
              ${attempt > 0 ? `<p class="error">Please type a username using only letters, numbers, - or _.</p>` : ""}`),
          questions: [{ prompt: "Username", name: "username", required: true, placeholder: "e.g. P01", columns: 30 }],
          button_label: "Continue",
          data: { phase: "username" },
          on_load: () => {
            const input = document.querySelector("#input-0");
            if (input) {
              input.setAttribute("autocomplete", "off");
              input.setAttribute("autocapitalize", "off");
              input.setAttribute("spellcheck", "false");
              input.focus();
            }
          },
          on_finish: (data) => {
            attempt++;
            data.username_raw = data.response.username;
            const name = cleanName(data.response.username);
            if (name) setUsername(name);
          },
        },
      ],
      loop_function: () => !PID, // ask again until a usable name is entered
    });
  }

  let practiceStarted = false;
  let askExit = false, exitedEarly = false; // "Exit early" on a break screen
  let firstBreak = null, lastSkippable = null; // the part of the timeline that "Exit early" skips
  for (const r of rows) {
    switch (r.display) {
      case "Start":
        timeline.push({
          type: jsPsychHtmlButtonResponse,
          stimulus: page(`
            <h1>Welcome!</h1>
            <p>Thank you for taking part. This study takes about <strong>20 minutes</strong>.</p>
            ${CONFIG.mouse ? `<p class="note"><strong>Mouse mode:</strong> the mouse pointer stands in for gaze and the camera is not used.</p>` : ""}
            <ul class="checklist">
              <li>🔊 Turn your <strong>sound on</strong>. There are videos with instructions.</li>
              <li>🤫 Find a quiet place where you won't be interrupted.</li>
              <li>📵 Close other programs and put your phone away.</li>
            </ul>`),
          choices: ["Start"],
          data: { phase: "welcome" },
        });
        if (CONFIG.audioCheck) timeline.push(audioCheck());
        // Ask for the camera now, before full screen: the browser's permission pop-up would
        // otherwise throw the participant out of full screen later. The answer is remembered
        // for the rest of the visit, so SaccadeJS does not ask again.
        if (!CONFIG.mouse) timeline.push(cameraPermission());
        if (CONFIG.fullscreen) {
          timeline.push({
            type: jsPsychFullscreen,
            fullscreen_mode: true,
            message: page(`<p>The study runs in full screen.</p>`),
            button_label: "Go full screen",
            data: { phase: "fullscreen" },
          });
        }
        timeline.push(video("intro", "Introduction"));
        break;

      case "Practice":
        if (!practiceStarted) {
          practiceStarted = true;
          timeline.push(video("demo", "How the task works"));
          timeline.push({
            type: jsPsychHtmlButtonResponse,
            stimulus: page(`<h2>Practice</h2>
              <p>Let's practice. You will see a picture for 5 seconds. Just look at it.</p>
              <p>Then you will be asked: <em>Would you be interested in learning more about this picture?</em>
              Click 👍 for yes or 👎 for no.</p>`),
            choices: ["Start practice"],
            data: { phase: "practice_instructions" },
          });
        }
        // Collected here; added to the timeline (as a repeatable block) at End_of_prac.
        if (CONFIG.fixationMs > 0) practiceTrials.push(fixation("practice", r));
        practiceTrials.push(pictureTrial(r, "practice"));
        practiceTrials.push(interestTrial(r, "practice"));
        break;

      case "End_of_prac": {
        // Practice trials + the "thanks for practicing" video. The replay button on that video
        // repeats the whole practice; the blue arrow moves on.
        const endVideo = video("endPractice", "End of practice", { replayEndsTrial: true });
        timeline.push({
          timeline: [
            {
              timeline: [{
                type: jsPsychHtmlButtonResponse,
                stimulus: page(`<h2>Practice again</h2><p>Here are the practice pictures again. Click the red dot,
                  look at the picture, then answer 👍 or 👎.</p>`),
                choices: ["Start practice"],
                data: { phase: "practice_again" },
              }],
              conditional_function: () => practiceRound > 0,
            },
            { type: jsPsychHtmlKeyboardResponse, stimulus: "", choices: "NO_KEYS", trial_duration: 0,
              on_start: () => { practiceRound++; }, data: { phase: "practice_round_start" } },
            ...practiceTrials,
            endVideo,
          ],
          loop_function: (d) => d.filter({ phase: "video", video: "endPractice" }).last(1).values()[0].response === 0,
        });
        break;
      }

      case "Start_Encoding":
        timeline.push(video("beginEncoding", "Begin main task"));
        break;

      case "ET_instr":
        timeline.push(etSetup());
        break;

      case "Cal_instr":
        timeline.push(CONFIG.calVideo ? video("calibration", "Calibration instructions") : calibrationInstructions);
        if (CONFIG.calVideo && CONFIG.manual) {
          timeline.push({
            type: jsPsychHtmlButtonResponse,
            stimulus: page(`<div class="friends">🐰🐸🦉</div>${researcherNote}`, "center"),
            choices: ["Start"],
            data: { phase: "manual_calibration_note" },
          });
        }
        break;

      case "Calibration":
        timeline.push(calibrationBlock());
        break;

      case "Encoding_Instructions":
        timeline.push({
          type: jsPsychHtmlButtonResponse,
          stimulus: page(`<h2>Now the real task</h2>
            <p>You will see <strong>${nEncoding} pictures</strong>, in ${nBlocks} parts with short breaks in between.</p>
            <ol class="big-steps">
              ${CONFIG.fixationMs > 0 ? '<li>A dot appears in the middle of the screen. When it turns <strong style="color:#e02424">red</strong>, click on it.</li>' : ""}
              <li>A picture appears for 5 seconds. <strong>Look at it naturally</strong>, wherever you like.</li>
              <li>Then answer: <em>Would you be interested in learning more about this picture?</em> 👍 or 👎</li>
            </ol>
            <p>Please keep your head still and stay in the same position.</p>`),
          choices: ["Begin"],
          data: { phase: "encoding_instructions" },
        });
        break;

      case "Encoding":
        if (CONFIG.fixationMs > 0) {
          timeline.push(fixation("encoding", r));
        }
        timeline.push(pictureTrial(r, "encoding"));
        timeline.push(interestTrial(r, "encoding"));
        break;

      case "Break":
        if (firstBreak === null) firstBreak = timeline.length;
        timeline.push({
          type: jsPsychHtmlButtonResponse,
          stimulus: () =>
            page(`<div class="friends">☕</div>
            <h2>Time for a short break</h2>
            <p>You have finished <strong>part ${block} of ${nBlocks}</strong>.</p>
            <p>Rest your eyes for a moment. When you continue, you will do a quick calibration with the animals,
            so please return to the <strong>same position</strong> as before.</p>`, "center"),
          choices: ["Continue", "Exit early"],
          button_html: (choice, i) => `<button class="jspsych-btn${i === 1 ? " exit-btn" : ""}">${choice}</button>`,
          data: { phase: "break" },
          on_finish: (data) => {
            data.block = block;
            block++;
            askExit = data.response === 1;
          },
        });
        // "Exit early" asks once more, so an accidental click doesn't end the study.
        timeline.push({
          timeline: [{
            type: jsPsychHtmlButtonResponse,
            stimulus: page(`<div class="friends">👋</div>
              <h2>Do you want to stop now?</h2>
              <p>That is okay. Your answers so far will be saved.</p>`, "center"),
            choices: ["No, keep going", "Yes, stop"],
            data: { phase: "exit_confirm" },
            on_finish: (data) => {
              exitedEarly = data.response === 1;
              data.exited_early = exitedEarly;
              data.block = block - 1; // the last finished part
            },
          }],
          conditional_function: () => askExit,
        });
        break;

      case "End":
        if (CONFIG.fullscreen) {
          timeline.push({ type: jsPsychFullscreen, fullscreen_mode: false, delay_after: 0, data: { phase: "fullscreen_exit" } });
        }
        timeline.push(video("end", "Thank you"));
        lastSkippable = timeline.length;
        break;

      default:
        if (r.display) console.warn("Unknown display in spreadsheet:", r.display);
    }
  }

  // After "Exit early", skip everything up to the final save screen (but still leave full screen).
  if (firstBreak !== null) {
    for (let i = firstBreak; i < (lastSkippable ?? timeline.length); i++) {
      if (timeline[i].data && timeline[i].data.phase === "fullscreen_exit") continue;
      timeline[i] = { timeline: [timeline[i]], conditional_function: () => !exitedEarly };
    }
  }

  // ---------------------------------------------------------------- finish + save
  const save = () => jsPsych.data.get().localSave("json", filename() || `memory_encoding_et_${STAMP}.json`);
  timeline.push({
    type: jsPsychHtmlButtonResponse,
    stimulus: () => {
      const enc = jsPsych.data.get().filter({ phase: "encoding" }).values();
      const interest = jsPsych.data.get().filter({ phase: "encoding_interest" }).values();
      const onImg = enc.map((d) => d.prop_on_image).filter(Number.isFinite);
      const vals = jsPsych.data.get().filter({ phase: "validation" }).values();
      const rowsHtml = [
        ["Participant", PID],
        ["Pictures shown", enc.length],
        ["Interested (👍)", `${interest.filter((d) => d.interest === "yes").length} of ${interest.length}`],
        ["Mean gaze samples / picture", enc.length ? Math.round(enc.reduce((a, d) => a + (d.n_gaze_samples || 0), 0) / enc.length) : "n/a"],
        ["Mean proportion of gaze on picture", onImg.length ? (onImg.reduce((a, b) => a + b, 0) / onImg.length).toFixed(2) : "n/a"],
        ...(() => {
          const s = GazeMeasures.summarize(enc);
          const f = (v) => (v == null ? "n/a" : v.toFixed(2));
          return [
            ["Valid trials (≥50% tracked)", `${s.n_valid_trials} of ${s.n_trials}`],
            ["Looking time on object side (prop.)", f(s.overall.mean_prop_object_side)],
            ["… negative objects", f(s.by_emotion.neg && s.by_emotion.neg.mean_prop_object_side)],
            ["… neutral objects", f(s.by_emotion.neu && s.by_emotion.neu.mean_prop_object_side)],
            ["Looking time on left half (prop.)", f(s.overall.mean_prop_left)],
          ];
        })(),
        ...vals.map((v) => [
          `Validation (round ${v.calibration_round}, try ${v.attempt})`,
          `${v.median_error_width == null ? "n/a" : (100 * v.median_error_width).toFixed(1) + "% of screen width"} · ${v.percent_correct_half ?? "n/a"}% on correct half`,
        ]),
      ];
      const msg = USE_PIPE
        ? "Press <strong>Finish</strong> to save your data, and keep this page open until it says the data are saved."
        : "Please download your data file.";
      return page(`<h1>Thank you!</h1><p>${exitedEarly ? "You can stop here." : "The study is complete."} ${msg}</p>
        ${CONFIG.debug ? `<dl class="summary">${rowsHtml.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>` : ""}`);
    },
    choices: [USE_PIPE ? "Finish" : "Download data"],
    data: { phase: "end" },
    on_finish: (data) => {
      // Participant-level gaze summary (valid encoding trials), saved on this row.
      const s = GazeMeasures.summarize(jsPsych.data.get().filter({ phase: "encoding" }).values());
      data.gaze_summary = s;
      data.n_valid_trials = s.n_valid_trials;
      data.mean_prop_object_side = s.overall.mean_prop_object_side;
      data.mean_prop_object_side_neg = s.by_emotion.neg ? s.by_emotion.neg.mean_prop_object_side : null;
      data.mean_prop_object_side_neu = s.by_emotion.neu ? s.by_emotion.neu.mean_prop_object_side : null;
      data.mean_prop_left = s.overall.mean_prop_left;
      // Left/right calibration check: the attempt used in each calibration round.
      const vrows = jsPsych.data.get().filter({ phase: "validation" }).values();
      const lastPerRound = {};
      for (const v of vrows) if (v.calibration_used !== false) lastPerRound[v.calibration_round] = v;
      data.percent_correct_half_by_round = Object.values(lastPerRound).map((v) => v.percent_correct_half);
      // Drift correction summary.
      const fx = jsPsych.data.get().filter({ phase: "encoding_fixation" }).values();
      const ok = fx.filter((r) => r.drift_ok);
      data.drift_n_ok = ok.length;
      data.drift_n_trials = fx.length;
      data.exited_early = exitedEarly;
      data.n_pictures_seen = jsPsych.data.get().filter({ phase: "encoding" }).count();
      data.head_warnings = fx.filter((r) => r.head_warning).length;
      const checks = jsPsych.data.get().filter({ phase: "head_check" }).values();
      data.head_warnings_calibration = checks.filter((r) => r.head_warning).length;
      data.head_overrides = [...fx, ...checks].filter((r) => r.head_override).length;
      data.n_head_moved_trials = jsPsych.data.get().filter({ phase: "encoding" }).values().filter((r) => r.head_moved).length;
      data.drift_median_offset_px = ok.length ? median(ok.map((r) => r.drift_offset_px)) : null;
      if (!USE_PIPE) save();
    },
  });
  // Local mode only: stay on a re-download screen. With DataPipe the timeline must END here,
  // because the extension writes the final file when the experiment finishes.
  if (!USE_PIPE) {
    timeline.push({
      timeline: [
        {
          type: jsPsychHtmlButtonResponse,
          stimulus: () => page(`<h2>Data downloaded</h2><p>Look in your Downloads folder for a file starting with <code>memory_encoding_et_${PID}</code>.</p>`),
          choices: ["Download again"],
          data: { phase: "done" },
          on_finish: save,
        },
      ],
      loop_function: () => true,
    });
  }

  window.ET = { jsPsych, CONFIG, rows, filename };
  jsPsych.run(timeline);

  // ---------------------------------------------------------------- helpers
  function parseCSV(text) {
    const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim() !== "");
    const split = (line) => {
      const out = [];
      let cur = "", quoted = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (quoted) {
          if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
          else if (c === '"') quoted = false;
          else cur += c;
        } else if (c === '"') quoted = true;
        else if (c === ",") { out.push(cur); cur = ""; }
        else cur += c;
      }
      out.push(cur);
      return out.map((s) => s.trim());
    };
    const head = split(lines[0]);
    return lines.slice(1).map((l) => {
      const v = split(l);
      return Object.fromEntries(head.map((h, i) => [h, v[i] ?? ""]));
    });
  }

  // Gorilla's randomise_trials: rows with the same number swap among their own positions.
  function gorillaRandomise(list, shuffle) {
    const out = list.slice();
    const groups = {};
    list.forEach((r, i) => {
      const g = (r.randomise_trials || "").trim();
      if (g) (groups[g] = groups[g] || []).push(i);
    });
    for (const idx of Object.values(groups)) {
      const shuffled = shuffle(idx.map((i) => list[i]));
      idx.forEach((pos, k) => (out[pos] = shuffled[k]));
    }
    return out;
  }
})();
