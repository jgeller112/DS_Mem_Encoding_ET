# DS_Mem_Encoding_ET
Memory encoding task with webcam eye tracking, built with jsPsych 8.2.3 and SaccadeJS 1.0.0.
Data are saved to Google Drive through DataPipe.

**Live:** https://jgeller112.github.io/DS_Mem_Encoding_ET/

## Flow
The order of screens comes from `lists/encoding_CB1.csv` (one row per screen, `display` column):

| display | what runs |
|---|---|
| (first) | **username** entry (letters, numbers, `-`, `_`; skipped if `?pid=` is in the URL) |
| Start | welcome, fullscreen, intro video (`1_Intro`) |
| Practice | demo video (`2_EncDemo`), then 3 practice trials |
| End_of_prac | video `3_TYpractice` |
| Start_Encoding | video `4_BeginEnc` |
| ET_instr | eye-tracking instructions, camera check, 15 s timing check |
| Cal_instr | narrated calibration video (`videos/calibration_instructions.mp4`, 73 s, captions); `calvideo=0` uses 4 text pages instead |
| Calibration | animal calibration (9 points across the screen), then validation (3 points on the left, 3 on the right). Passes if at least `minhalf`% of gaze is on the correct half on **both** sides; otherwise one more attempt, and then the better of the two is used |
| Encoding_Instructions | main-task instructions |
| Encoding | centre dot (black → red, participant clicks it), picture **5 s** (gaze recorded), then "Would you be interested in learning more about this picture?" 👍 / 👎 |
| Break | rest screen (every 15 pictures), followed by a quick recalibration. **Exit early** asks "Do you want to stop now?"; "Yes, stop" goes straight to the save screen (`exit_confirm` row; `exited_early` and `n_pictures_seen` on the `end` row) |
| End | video `5_TYenc`, finish and upload (if DataPipe refuses the data, a backup file downloads and the participant is asked to send it) |

Rows with the same `randomise_trials` number are shuffled among their own positions (Gorilla's rule).
So the 60 pictures are randomised across all four blocks, and the breaks and recalibrations stay in place.
After each video there are two image buttons: ↻ (watch again) and a blue arrow (continue), which unlocks when the video ends.

## Run locally
The webcam needs http://localhost or https.

    python3 -m http.server 8000
    # open http://localhost:8000/

## URL options
| option | default | meaning |
|---|---|---|
| `pid` | (asked) | username; skips the username screen |
| `mouse=1` | off | no webcam; the mouse stands in for gaze (testing) |
| `debug=1` | off | gaze dot, camera diagnostics, summary at the end |
| `manual` | on | each calibration animal waits until **SPACE** is pressed while the participant looks at its red dot (the participant presses it, or a researcher via Zoom remote control). `manual=0` = timed (each animal moves on by itself) |
| `calvideo=0` | on | text calibration instructions instead of the narrated video |
| `audiocheck=0` | on | skip the sound check at the start |
| `skipvideos=1` | off | Continue is active while videos play (piloting) |
| `duration` | 5000 | picture duration (ms) |
| `attempts` | 2 | calibration attempts per round: if validation fails, calibrate again, up to this many times, then continue with the best attempt |
| `headcheck` | on | warn at the red dot if the face is lost or the head moved closer/farther (`headcheck=0` = record only) |
| `drift` | on | correct each picture's gaze using the gaze on the red dot (`drift=0` = record only) |
| `fixation` | 1000 | how long the centre dot stays black before turning red (ms; 0 = skip the dot screen). The participant clicks the red dot to see the picture; `rt` (red → click), `early_clicks`, `click_x/y` are saved on the `*_fixation` rows |
| `minhalf` | 80 | calibration passes if at least this % of gaze is on the correct screen half for the left animals **and** for the right animals |
| `timesync=0` | on | skip the timing check |
| `fullscreen=0` | on | don't go fullscreen |
| `save=local` | off | download the file instead of sending it to DataPipe |
| `expid` | NkwHLgr7HpTR | DataPipe experiment ID |

Quick pilot without a webcam: `?pid=TEST&mouse=1&skipvideos=1&save=local`

## Data (JSON, one row per screen; filter on `phase`)
- `encoding`: `composite_image`, `background`, `object`, `condition`, `emotion` (neg/neu), `object_side`,
  `block`, `encoding_trial`, `image_rect` (picture position in px), `gaze_data` (`[{x, y, t}]`, px, t in ms from
  picture onset), `n_gaze_samples`, `prop_on_image`, `saccade_timing`.
- **Left/right ROIs** (screen halves, split at `roi_midline_x`), on every `encoding` row:
  `left_ms`, `right_ms`, `offscreen_ms`, `lost_ms`, `prop_tracked`, `prop_left`, `prop_right`,
  `object_side_ms`, `other_side_ms`, `prop_object_side`, `object_minus_other_ms`,
  `valid_trial` (≥50% of the 5 s tracked), and `interest` / `interest_rt`.
  Looking time = time from each gaze sample to the next, capped at 100 ms, so tracking dropouts aren't counted (see `js/gaze-measures.js`).
- **Summary** on the `end` row: `gaze_summary` (valid trials, overall and by emotion, object side, condition and interest),
  `percent_correct_half_by_round` (the attempt used in each round),
  plus `mean_prop_object_side`, `mean_prop_object_side_neg`, `mean_prop_object_side_neu`, `mean_prop_left`, `n_valid_trials`.
- `encoding_interest` / `practice_interest`: `interest` (yes/no), `rt`, plus the same item columns.
- `calibration` / `validation` (`calibration_round`, `attempt`): `median_error_px`, `median_error_width`, `median_error_viewport`,
  `percent_in_roi` (% of samples within 150 px of each animal), `percent_correct_half` (for animals left or right of centre:
  % of samples on the same screen half; centre animals excluded; off-screen counts as wrong) and `percent_correct_half_by_point`,
  `percent_correct_left` / `percent_correct_right` (pass rule), `calibration_used` (this attempt was used for the pictures), `raw_gaze`, `samples_per_sec`.
- `calibration_choice` (end of each round): `attempt_used`, `n_attempts`, `calibration_passed`, `calibration_restored` (went back to an earlier attempt).
- `audio_check` (after the welcome page; one row per try): a voice says "Click on the dog / apple / car"; `target`, `answer`, `correct`,
  `n_plays`, `audio_error`. Repeats until correct; after 2 misses "Continue anyway" appears. `audio_check_passed` is on every row.
- `video`: which video, how many times it was watched (one row per viewing).

Every row has `participant_id` / `username`. Saved to Google Drive by DataPipe as
`memory_encoding_et_<username>_<timestamp>.json`.

## Calibration video
Made on a Mac from `tools/calibration-video/`: the narration is in `script.json` (voice: Allison (Enhanced), macOS text-to-speech)
and the animation is in `scenes.html`. To change the wording or the voice:

    cd tools/calibration-video && npm install
    node make.mjs                          # or: node make.mjs --voice "Ava (Premium)"

## Files
- `js/experiment.js`: reads the spreadsheet and builds the timeline
- `audio/`: the spoken clips for the sound check (macOS voice Allison)
- `js/plugin-animal-calibration.js`: animal calibration and validation plugin for SaccadeJS
- `lists/encoding_CB1.csv`: trial list (the `.jpg` names in the sheet map to the `.jpeg` files in `Images/`)
- `Images/`, `videos/`: stimuli

## Before collecting data
- `minhalf` is 80%; check it against pilot data.
- Run one real session and check that the file appears in Google Drive.

### Drift correction (red dot)

Before each picture the participant clicks the red dot, so they are looking at it. The gaze recorded in the
500 ms before the click tells us how far off the tracker currently is. That offset is subtracted from the next
picture's gaze before the left/right measures are computed.

- On the `encoding_fixation` rows: `dot_gaze` (samples on the dot), `drift_offset_x` / `drift_offset_y` / `drift_offset_px`
  (median gaze minus dot centre, px), `drift_spread_px` (how steady the gaze was), `drift_n_samples`, `drift_ok`, `drift_reason`.
- No correction (`drift_ok: false`) if there were fewer than 4 samples, the gaze was not steady (spread > 5% of the screen
  diagonal), or the offset was larger than 15% of the diagonal (probably not looking at the dot).
- On the picture (`encoding`) rows: `drift_applied`, the offset used, `gaze_data` (corrected), `gaze_data_raw` (uncorrected),
  and `prop_left_raw` / `prop_object_side_raw` for comparison. All other gaze measures use the corrected gaze.
- End row: `drift_n_ok`, `drift_n_trials`, `drift_median_offset_px`.
- `?drift=0` records the offsets but does not correct the gaze.

### Head position check

SaccadeJS reports, for every camera frame, whether it found a face and the distance between the eyes in the
camera image (bigger = closer). The distance during the **first calibration round** is the reference for the whole
session; later calibrations do not change it.

- **Before every calibration attempt** (`head_check` rows): the same pause screen as below appears if the face is not
  visible or the distance is more than 20% off; calibration starts once they are back. (Round 1: face only.)
- **After a calibration:** if they were out of position during it (`head_distance_ok: false`), it counts as failed and
  is repeated, within the `attempts` limit.
- **If the pause lasts 30 s**, "Please ask the researcher for help" and a "Continue anyway" button appear
  (`head_override: true`). Continuing turns off the distance check until the next scheduled calibration round.

- **At the red dot before each picture:** if in the last second the face was found on fewer than 60% of frames, or the
  eye distance is more than 20% off the reference (too close / too far), the dot is replaced by a
  "Please check your position" message with a large camera view. It continues by itself once the face has been in
  position for 1 s. Pictures are never interrupted.
- **After a warning**, once they are back in position, they click the red dot and the study goes on; there is no extra
  calibration. The drift on that dot still corrects the next picture's gaze.
- **During the picture** nothing is interrupted, but `head_moved` is set to true if the face was found on fewer than 60% of
  frames, or the eye distance went more than 20% from the reference (5th/95th percentile, `head_distance_ratio_min/max`).
- Data: dot rows `head_warning`, `head_problem` ("face not found" / "too close" / "too far"), `head_warning_ms`, and `head_override`;
  picture rows `face_found_prop` (share of frames with a face during the picture) and `head_distance_ratio`
  (eye distance / reference); calibration rows `head_baseline_iod` (eye distance during that calibration), `head_reference_iod`,
  `head_distance_ratio`, `head_distance_ok`; end row `head_warnings`, `head_warnings_calibration`, `head_overrides`, `n_head_moved_trials`.
- URL: `headcheck=0` turns the warnings off (still recorded).

### Camera permission and full screen

- The camera is requested on its own screen **right after the welcome page, before full screen**. The browser's permission
  pop-up would otherwise throw the participant out of full screen. The answer is remembered for the visit, so the
  camera setup later does not ask again (`camera_permission` row, `camera_allowed`). If the camera is blocked or busy,
  the screen explains how to fix it and offers "Try again".
- If the participant leaves full screen anyway (Esc, a pop-up, switching windows), a "Back to full screen" screen appears
  after the camera setup and before every calibration (`fullscreen_reenter` rows, with `at`).

### Pictures load before they are shown

All pictures are decoded into memory after the loading screen and kept there, and each picture trial shows that decoded
picture directly (the jsPsych image plugin made a new copy that appeared 40–330 ms late), and the red dot only turns red once the
next picture is ready (`image_wait_ms` on the dot row). Picture rows record `image_loaded` (ready at trial start) and
`image_onset_delay_ms` (0 = shown at once) and `picture_onset_ms` (ms from trial start to the first screen frame showing the
picture). All left/right measures count from `picture_onset_ms`; `gaze_data` keeps times from trial start, so subtract
`picture_onset_ms` to get time from picture onset. The `preload` row records the browser (`user_agent`), `screen_size` and
`device_pixel_ratio`.

