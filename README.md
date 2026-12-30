# FreeFit

Personal workout logger built with Expo / React Native. Training is stored locally in SQLite and never leaves the
phone. There is no login: the optional [Friends](#friends) screen shares a small weekly summary with people you add.

## First run

A fresh install opens on a welcome screen: four CC0 photographs cross-fading behind the pitch,
with a Begin button (`src/screens/LandingScreen.tsx`, images and provenance in
`assets/onboarding/`). Anyone who already has plans, from an older build or a CSV import, skips
straight to their day: the navigator picks its first route from `isOnboarded() || hasAnyTemplates()`.

**Why a slideshow rather than a static hero or a video.** The published comparisons are thin and
almost entirely vendor marketing: the one thing they agree on is that a slow-loading hero costs
more than any motion gains. Bundled stills cost no network at all, so the drift reads as premium
without the download: about 0.6MB for the set. A viewer who has asked the system for reduced
motion gets a single still instead.

**Setup** (`src/screens/OnboardingScreen.tsx`) asks which of the three tabs you'll use, then for
each one: *build me a plan* or *I'll make my own*.

- **Make my own**: a bouncing arrow pointing at a button that creates a blank plan and drops you
  into its real editor. Come back with something in it and the step explains what happens next:
  templates pop up on the current day, faded, and the cycle moves on once you've completed one.
- **Build me a plan**: a short questionnaire, then `src/domain/planner.ts` writes the plan. For
  strength: height, bodyweight, how long you've trained, days a week, time per session, what kit
  you can get to, and what you're after. For stretching: days, length, body parts to focus on or
  skip. For cardio: days, length, how hard, and what you can train on.

The flow's shape lives in `src/domain/onboardingSteps.ts` (`stepsFor`, unit-tested): a mode's
questionnaire only joins the flow once its path is chosen, so the progress bar grows as you commit
rather than promising questions that may never be asked. It is one screen driving a step list, not
a stack of routes, so going back never loses an answer. **Templates ⋯ → Build me a plan…** re-opens
it later.

### The planner

`src/domain/planner.ts` is an algorithm, not an AI call: a model would need a network round trip
and an API key, and the whole pitch is that the app costs nothing and phones nobody. It is pure
(profile + catalogue in, plan out), so it is covered by `npm test` and the database writing stays
in `src/db/repo/plans.ts`.

- **The split** follows the days asked for: 1 → Full Body, 2 → two different full-body days (A squats
  first, B hinges first), 3 → Push/Pull/Legs, 4 → Upper/Lower ×2 (Upper A leads with the press,
  Upper B with the pull, so the week is balanced), 6 → PPL ×2. Session length sets the exercise
  count (roughly one per seven minutes, 3–8). Each session lists its compounds first.
- **Equipment** is read off each exercise's name, the same trick the progression engine uses for
  rep ranges. Nothing you didn't tick is ever prescribed; bodyweight is always available, so
  ticking nothing still produces a real plan.
- **Slots** are filled by score: the right category, then the right role (compound before
  isolation), then the right pattern on a leg day (a squat *and* a hinge, not two squats).
  Variety across the week is a tie-breaker worth half a point: never a reason to put a squat in
  the hinge slot because the leg curl was used on Monday. Main-lift slots prefer what loads best
  (barbell, then dumbbell, then machine) and avoid bodyweight compounds while there's kit to use;
  upper-day back work is rows and pulls, never the deadlift; and two variants of one movement
  (a dumbbell row and a single-arm dumbbell row) don't share a session.
- **Rep ranges** come from the goal (strength 4–6 on compounds, muscle 6–10, general 8–12), except
  where that would be silly: bodyweight work that can't be loaded gets 12–20, bar work (pull-ups,
  dips) 5–8 / 6–12 / 8–12, and the genuinely hard bodyweight moves (Nordic curls, ab-wheel
  rollouts, pike push-ups) 4–8.
- **Starting weights** are a share of bodyweight scaled by experience and rounded to the plate,
  deliberately on the light side: the overload engine adds weight from the first session, so
  starting under costs a week and starting over costs an injury. Dumbbell numbers are capped:
  they are what goes in one hand. Bodyweight and bar work start at zero and progress on reps; a
  loaded movement the table doesn't know is priced as an isolation rather than left at 0 kg.

"Build me a plan" (on an empty day, a templates list, or **Build me a new schedule**) opens straight
on the first question: the button has already said which tab and that you want it built.

## First-run tips

New users get a bouncing arrow, a pulsing ring and one line of text pointing at a real control,
one tip at a time: the tick, the rest timer (and that holding it opens its settings), the plans
list, the calendar and charts, the day arrows, an exercise's ⋯ menu, hold-to-drag, auto mode, and
so on. A tip only shows when its control is on the screen in front, so each screen teaches itself
the first time it is opened. Using the control counts as having seen its tip, so they never
repeat what someone has just done. **Skip tips** turns them all off; **Show tips again** (the ⋯
menu on the templates screen) brings them back.

How it fits together: controls are wrapped in `TipTarget` (registered only while their screen is
focused), `TipHost` measures them a few times a second and draws the tip in a full-window overlay
that lets touches through to the control, and modal screens wrap themselves in `TipScope` because
a sheet is laid out apart from the window. The order and the placement maths are pure and tested
(`domain/tips.ts`); what has been seen is stored in settings.

## Schedules

Each tab's plans live in a **schedule**: a named training block. Only the active one is listed,
cycled or suggested, so switching swaps a whole block without touching the one you were on, and
generating a plan arrives as a *new* block rather than six templates sharing one cycle. The three
tabs are independent, so changing your lifting block leaves stretching alone.

Reach them from the banner at the top of any templates or routines list. Deleting a block takes
its plans with it; days you have already logged keep their own copy and are untouched. The CSV
backup carries schedules, so an export/import round-trip keeps the grouping.

## Exercise visuals

Every exercise shows a **body map** of what it trains: the worked muscles lit on a figure, bright
for the primary ones and dim for the rest. Rows show the side that carries the work; the exercise
info screen shows front and back together with the muscles written out.

**Exercises show the movement itself.** 73 of the catalogue's exercises have a line drawing of
the exercise being done: a dumbbell curl is a figure curling a dumbbell, a bench dip is a figure
on a bench. These come from [Workout Guide](https://github.com/bryllim/workout-guide) by Bryl
Lim, whose pose artwork derives from [Everkinetic](https://github.com/everkinetic/data), both
under **CC BY-SA 4.0**. The licence asks for credit, a link and a note of changes, which the
in-app **About & credits** screen carries (templates list, ⋯ menu). ShareAlike binds the artwork
and our changes to it, not this app's own code.

**Stretches and anything without a drawing fall back to the body map**, which is also the panel
shown alongside the drawing on the exercise info screen. The illustration set covers only 14
stretches against our ~100, and an exercise you invent has no drawing by definition, so the body
map is what keeps every row looking like something.

**The figure's anatomy is traced art, not primitives.** It comes from
[react-native-body-highlighter](https://github.com/HichamELBSI/react-native-body-highlighter)
(MIT), which is built on react-native-svg, already a dependency. An earlier version of this file
assembled a figure out of ellipses and rounded rectangles and looked exactly like what it was.
The trade is that traced art cannot be posed, so the body map stands still and the exercise's
equipment is named in the info panel rather than drawn into its hands.

### Generating the drawings

`src/assets/exerciseArt.ts` is generated, not hand-written: the first animation frame of each
exercise, its single compound path lifted out of the SVG wrapper, coordinates rounded to one
decimal. **Tokenise the path properly when touching this.** SVG lets `-2.124.757` mean *two*
numbers, since a second decimal point ends the first and starts the next; a regex over
`\d+\.\d+` misses the leading-dot form and silently merges the pair, which corrupts every
drawing and crashes the renderer rather than just looking wrong.

The muscles are read off the exercise's **name** (`src/domain/muscles.ts`, unit-tested), the same
trick already used for rep ranges and equipment, falling back to its category. That means an
exercise you invent five seconds ago gets a body map too, with nothing to fill in.

## How it works

### Workout tab

- A new template is only kept once it has an exercise: leaving the editor of a template you just created discards it again.
- **All three tabs work the same way.** Templates, stretch routines and cardio routines: hold a row to drag it in the cycle, ⋯ for *Use today / Edit / Delete*, tap the "Up next" banner on the day to swap in a different one, hold an item on a day or in an editor to drag it into place, and a day that isn't from a routine offers to be saved as one. Adding or removing an item on a day that came from a routine keeps the routine in step, exactly as strength does.
- **Templates** (list icon, top left): named workouts (e.g. Push / Pull / Legs) made of exercises, each with target **weight and reps per set** and its own **progression** switch (on by default). Templates cycle in list order; use the arrows to reorder.
  - **Auto order** (switch at the top of a template) rotates the starting point one exercise further along every time the template runs, so the same exercise isn't always the one you reach tired. The rotation comes from how many times the template has been locked in, so un-locking a day rotates back by itself.
  - **Supersets**: an exercise's ⋯ menu offers *Superset with…* to pair it with another (or *Add to superset…* for three or more). Pairs sit inside one bracket on the template and on the day, move together when you reorder, and rotate as one unit under auto order. Fresh installs seed the Reverse Preacher Curl + Overhead Triceps Extension pair in Push and Legs as a superset.
  - **Variety, per exercise** (under each exercise's progression rule, in the template editor and in its dropdown on the day: *Off / every 4 / 6 / 8 workouts*): every so many runs of its template, that exercise swaps for a close alternative that hits the same muscles from a different angle, so nothing goes stale. Each exercise counts from its own last change, and at most two change in one session (`dueForVariety` in `domain/planner.ts`, unit-tested); any others that are due wait for the next. A generated plan turns it on (every 6) for its accessories and leaves the main lifts and holds off. The swap is shown on the faded plan before you commit (**New** badge, *Replaces Barbell Curl*) and only happens when the template is locked in; an exercise's ⋯ menu can also **Swap for a similar one** now. The rules for what counts as close live in `alternativesFor` (also tested): same category, same reps-or-time, the same role (a main lift stays a main lift), leg exercises keep their movement pattern, loaded stays loaded (an overhead press never becomes a pike push-up), compounds stay in their family, and it must share a primary muscle. Among those it prefers a new angle on kit you own and movements you have done before, and rotates through the best ones rather than flipping between two. A swapped-in exercise starts from the weight you last used on it, or a sensible fraction of the one it replaces; bodyweight swaps take their own rep range. (Migration v26 moved the old per-template setting onto the exercises it used to rotate.)
- **Timed exercises**: an exercise is counted in reps or timed. Cardio and holds (plank, wall sit, dead hang, hollow hold) are timed by default; any exercise can be switched on its form (*Measured in: Reps / Time*). A timed set shows its time instead of kg × reps and has a ▶: tap it and the clock counts down (on the header timer and the lock screen too), and the set ticks itself and starts the rest when it ends. Stop it early and the time you actually did is logged. Tap the set to change the time, with presets (minutes for cardio, seconds for holds). Beating a time carries back to the template like beating a weight does; timed exercises have no rep progression. Progress shows the longest set and the total time. Under the hood the seconds live where reps would (`domain/measure.ts`), so ticking, targets and the red cross all work unchanged; migration v22 converted cardio logged as small rep counts into minutes.
- **Exercises**: a catalogue of movements grouped by category (Abs, Back, Biceps, Chest, Legs, Shoulders, Triceps to start; cardio lives in the [Cardio tab](#cardio-tab), and an old exercise already in the Cardio category keeps working), managed from the exercise picker (+ to add, ⓘ to edit). A starter list is seeded on first launch. **Categories are editable**: the chip row ends with **+ Category**, which adds one with a colour of your choice. The same goes for stretch body parts and HIIT groups. The chips filter to one category at a time: tapping another moves the filter, tapping the selected one clears it.
- **Defaults**: a fresh install seeds the **catalogues** only: the movements, stretches and conditioning exercises there are to pick from (`src/db/seed.ts`). It seeds no templates or routines at all; [setup](#first-run) writes those, so nobody starts on someone else's plan. Catalogue seeding only re-runs when `SEED_VERSION` moves, so an entry you deleted doesn't keep coming back.
- **Backup (CSV)**: the ⋯ button on the templates screen opens it. *Export everything* shares one CSV holding the catalogues, every template and routine, and the whole training history; *Export templates only* and *Export chart data* are the same file filtered. Every row starts with a `record` column saying what it is, so a spreadsheet can filter it into readable tables and the app can read it straight back. *Import a CSV* merges rather than overwrites: templates and routines of the same name are refilled from the file, and a day that is already logged is left exactly as it is, so importing twice changes nothing the second time.
- **Progress**: an exercise's ⋯ menu has **Progress**: a line chart of estimated 1RM, top set or volume over every session it appears in, with what changed since the first one. Bodyweight exercises (every session at 0 kg) chart **best set** and **total reps** instead, since there's nothing on a kilogram axis. The calendar's top-right button (there while workouts are shown) opens the same screen for **all** workouts (volume per session), and either view lists the other exercises to jump between them.
- **1RM and max-reps tests**: now and then, an exercise can be done as a one-off test instead of its regular sets: ⋯ on it (on the day or on the faded plan, before any of its sets is ticked) → **Do a 1RM test instead** or **Do a max reps test instead** (*max time test* for a timed exercise). The card gets a *1RM test* badge and its sets become attempts: the first one starts from your last test of that kind, or (never tested) from what today's heaviest set implies (Epley, rounded down to 2.5 kg); edit it like any set, **+ Add attempt** for the next one, and tick each one you made. The heaviest ticked attempt is the 1RM (one done for more than a rep shows as an estimate, *≈ 110 kg (100 kg × 3)*); max reps is the most reps ticked. The card shows the result and your last test of the same kind, and **Finish workout** lists it. **Back to regular sets** in the same menu puts the planned sets back (asking first if an attempt is ticked). Progression skips the exercise that day, so a test neither moves its targets nor counts as a miss, and the next run picks up from the last regular one; attempts never write to the template, and a test single isn't used as "last weight" for new or swapped exercises. Every test is listed with its date under **Tests** on the Progress screen (that exercise's, or all of them from the calendar's chart button), with the best of each kind marked. Stored as `workout_exercises.test_kind` ('1rm' / 'max', migration v31; `domain/exerciseTest.ts`, unit-tested); the CSV backup carries it in the `kind` column of `workout_set` rows.
- **Day screen**: the log for one calendar day, with ‹ › to move between days. Left open on today, it follows the date to the next day when the app comes back after midnight, *unless* something on that day was ticked in the last three hours: a late session locked away during a rest stays on its own day rather than starting a second one on the next and the title (Today ▾) opening the **calendar** (one icon per kind of thing logged: a barbell for a strength workout, and a mark each for stretching, yoga and cardio). Tap a day to see a preview (template name, each exercise with its sets, and a tick when it was completed), then **Go to day**. It opens showing everything (workouts, stretching, yoga and cardio, what a watch recorded included), with the tab you came from first in the day's preview, and its **title is a picker**: untick a kind to see only the others.
  - On **today**, the next template in the cycle is shown *faded*. Ticking any of its sets locks it in: every exercise and set from the template becomes a real entry for the day.
  - **Progressive overload** (`src/domain/progressionCore.ts`, unit-tested with `npm test`): when a template is locked in, each exercise looks at that template's recent runs and the template is updated so it always shows your current numbers. The faded preview shows what changed (`+1 rep`, `+2.5 kg · 8 reps`, `−2.5 kg deload`, `at max · add weight?`) before you commit.
    - **How it works**: double progression. Each exercise gets a rep range, inferred from its name (heavy barbell 6–10, rows/pulldowns 8–12, machines 10–15, lateral raises & co. 10–20, abs/calves 12–20, bodyweight 8–15) and then fitted around your current reps. It stays editable. A run counts as a success only if every set was ticked **and** hit its weight and reps (or went heavier: see below). On success: +1 rep per set until every set is at the top of the range, then +increment kg and back to the bottom. Bodyweight lifts (all sets 0 kg) add reps only and hold at the top with an "add weight?" nudge; enter a weight and they progress normally. Three real failures in a row (something ticked, but short) since the last change → one step back (weight if the increment is small relative to the load, otherwise a rep). A target you edit by hand after a run beats what you lifted that run.
    - **The numbers are yours**: type the exact kg step (e.g. 1.75), set the rep range, and choose whether a step lands after every good run or every 2nd/3rd/4th (the badge shows `1/2 runs` while it waits). Runs that fell short don't count and don't reset the tally.
    - **Weight only** (the second choice under the switch, next to *Reps, then weight*): each step adds the kg step to every set and leaves the reps exactly where they are, e.g. 5 × 5 at 100 kg → 102.5 kg → 105 kg. No rep range; extra reps on the day don't become the new target; the same good-run gate, *every N runs* and three-misses deload apply, except that the deload is always a weight step while there is weight to take off. Stored as `progression = 'linear'`.
    - **Linked exercises**: the same exercise in two templates (bench on Push A and on Push B) can progress as one. An exercise's ⋯ menu offers **Link with Push B…** (or *Link with another workout…* when there are several), on the day, on the faded plan and in the template editor; it asks whose numbers to start from when they differ. Linked rows are kept identical: number of sets, targets, hand-edit times, the progression rule and the run they last progressed from (`syncLinked` in `db/repo/templates.ts` runs after every write that touches one). Progression reads all of their runs, re-addressed to its own sets by position (`domain/linkedHistory.ts`, unit-tested), so a good Monday on Push A gives Push B its +1 rep on Thursday, and a run is still only used once. The side whose numbers were replaced stops counting its own earlier runs (`linked_at`), since they were done against other targets. Linked cards say *Linked with Push B*; **Unlink** in the same menu splits them again, each keeping the current numbers. A swap for a different exercise unlinks that slot. Only counted exercises in the same schedule can be linked. Backups carry the link (`link` column).
    - The same controls sit on each exercise **on the day screen**, behind a one-line dropdown under its sets: change the rule mid-workout without opening the template. It edits the template's rule, so the change sticks for next time.
    - Switched off, the targets only change when you edit them or beat a set on the day.
    - Each run is consumed once (`last_progressed_from`), so un-locking/re-locking a day never double-bumps, and a skipped run (nothing ticked) is ignored.
    - **Finish workout** (a button under the day once a template is locked in and something is ticked) applies the day's progression straight away instead of at the template's next lock-in, so the templates (and any linked copies) already show next session's numbers. A sheet lists what changed for each exercise (`Bench Press: +1 rep · 3 sets of 60 kg × 9`) and which template is next. The next lock-in finds the run already used and adds nothing. Finishing is repeatable: the button turns into *Finished · update templates*, and tapping it again takes the first finish back and judges the day afresh, so a set ticked late still counts. Un-ticking the whole day takes the finish back too. A row is only put back while it still holds what the finish wrote, so a hand edit or a beaten set since then wins. What a finish changed is kept in `settings` under `finished:<date>` (`db/repo/finish.ts`), for 60 days.
  - The cycle only moves on when a template is locked in, so a skipped day keeps showing the same suggestion tomorrow. After the last template it wraps back to the first.
  - **Not the workout you want today?** Tap the "Up next" banner to pick another template, or hold one in the templates list. Either way it replaces the suggestion until you tick a set; the cycle carries on from whatever you actually did. Once sets are ticked the day is a record of what happened, so switching is refused until you un-tick them.
  - **Beating a set carries back to the template automatically.** Edit a logged set above its target (more weight or more reps) and the template takes those numbers. **Going heavier counts even with fewer reps**: 65 kg × 8 against a 60 kg × 10 target is a step up you chose, so it becomes the target (no red ✕), progression treats the set as a pass, and the next workouts build on 65 × 8. Either way there's no prompt, and it isn't treated as a hand edit, so progression still judges the run normally. The push is undoable: the set remembers the target it pushed over (`sets.prior_target_*`), so one stepper tap too many and back again leaves the template where it was, and settling below the original target restores it. It only steers the template while the template still holds that set's numbers, so a hand edit or a later run's progression is never overwritten (`syncTarget` in `domain/setTargets.ts`, unit-tested).
  - **Falling short doesn't.** A set below its target shows a red ✕, the short number turns red, and the expanded row says *"Below 60.0 kg × 10: the template keeps its target"*. The day keeps your real numbers, the template keeps its target, and progression leaves that exercise where it is next time (badge: *same target*). Three such runs in a row still deload, so you're never stuck at a number you can't hit.
  - Tap a set to adjust weight/reps with the steppers; the card menu adds sets or removes an exercise. Ad-hoc exercises can be added to any day with **Add exercise**. **Hold any exercise** (on the day or in the template editor) and it lifts where it sits: drag it past the others and let go. No separate screen; supersets move as one unit.
  - You can edit today's workout before ticking anything: adding, removing or rearranging on the faded plan simply locks the template in first, so the plan becomes the day. **The ⋯ menu works on the faded plan too**: add a set, pair a superset, check Progress or drop an exercise before you have started. Anything that changes the day locks it in the same way (Progress just opens the chart).
  - **The day and its template stay in step, silently.** Adding or removing an exercise or a set on a day that came from a template does the same to the template: no prompt. Only *falling short* on a set is treated as "just today", via the red ✕.
  - **A day with no template can become one.** Add an exercise to a day that isn't from a template and it offers to save it: name it, and the day is linked to the new template, which joins the cycle.
  - Un-ticking the last ticked set reverses the lock-in: the template's exercises come off the day (ad-hoc ones stay), the faded suggestion returns and the cycle treats the day as not done.

### Cardio tab

The third tab was HIIT; it is now **Cardio**, which covers interval work, steady cardio, runs and rides. HIIT is a kind of cardio, so there is no separate "Cardio with HIIT" naming anywhere.

- **Run** and **Ride** (two small buttons at the top of the tab, on every day; a recording is always of now, so starting one from another day brings the view back to today): GPS tracking. The day's routine stays the main thing on the page; the big map card only takes over the top while something is recording, and finished runs and rides are listed with the day's blocks. (Researched against Strava, Apple Workout and Runna: one obvious action per screen, with a start for unplanned sessions kept small.) Tap one, get a 3-2-1, and it records distance, moving time, pace, kilometre splits, climb and your route on a map, with the phone locked (background location, `src/run/tracker.ts`). A spoken split every kilometre, a live lock-screen card, pause and resume (a pause leaves a gap in the route rather than a straight line), and a summary at the end with the map, splits and calories (from the bodyweight you gave in setup). Fixes that are too inaccurate or imply an impossible speed are dropped (`domain/run.ts`, unit-tested). Runs under 50 m aren't saved. On Android the map is Google Maps, which needs an API key (`android.config.googleMaps.apiKey` in app.json) or the app crashes the moment a map appears; without one, the run screen and summary draw the route themselves (`components/RouteSketch.tsx`). **History** lists every run (or every ride, switched at the top) with a distance chart, and both show on the calendar.
  - **A ride** is recorded the same way and kept in the same `runs` table (`sport` column, migration v25), with what differs for a bike in `SPORTS` in `domain/run.ts`: speed in km/h instead of pace, splits shown and read out every 5 km (stored per kilometre like a run's, grouped for display by `groupSplits`), a speed limit of 90 km/h rather than 43 before a fix counts as a GPS jump, and calories from cycling METs by speed rather than per kilometre. Friends see ride kilometres on their own line, so a long ride doesn't inflate a running total. The simulator can fake a route with `xcrun simctl location <device> start ...`.
- **intervals.icu** (the small *intervals.icu* / *Synced 4 min ago* link under the Run and Ride buttons): runs, rides, other cardio and yoga recorded on a watch (Garmin, chest strap and all) come in from [intervals.icu](https://intervals.icu). Paste your API key once (intervals.icu → Settings → Developer Settings; the athlete ID is optional, blank means whoever owns the key). The key goes in the keychain (`expo-secure-store`) and is only ever sent to intervals.icu, as HTTP basic auth with the user name `API_KEY`. After that the app syncs by itself on launch and whenever it comes back (at most every 15 minutes), and from **Sync now**.
  - **Where it goes.** Imports are rows of `runs` (migration v27: `source = 'intervals'`, `external_id` unique, so a re-sync updates rather than duplicates), which is why they show up everywhere a run does without anything else knowing: the day, History and its chart, the calendar, the streak, Friends' kilometres. Runs and rides keep their sport; anything else (a walk, the elliptical, rowing, a swim, HIIT) is sport `cardio` with its type kept in `activity_type`, shown by name and counted in time rather than kilometres in History's **Other** tab. Strength and Pilates never come in: the other two tabs log those. A switch turns other cardio off.
  - **Yoga** done with the watch comes in the same way, as sport `yoga`: intervals.icu's type `Yoga` (Garmin's yoga and mobility profiles), or a plain `Workout`/`Other` with yoga (or יוגה) in its name. It isn't counted as cardio. It has its own mark (a pink flower) and its own entry in the title's picker on the calendar, is listed with the day's stretching on the Stretching tab, and counts for the streak and as a stretching day for Friends. It comes in whether or not other cardio is on. Migration v32 makes the first sync after the update look through the whole chosen range once more, so yoga from before it comes in too.
  - **What comes with it.** The summary intervals.icu worked out (moving time, distance, climb, calories as the watch counted them, training load, average and max heart rate, time in each HR zone, the device), and, for each new activity, its streams: the route (thinned to a fix every 5 m) for the map, kilometre splits on a moving clock (a stop at the lights or an auto-pause gap isn't counted), and a heart-rate trace averaged to about 80 points for the chart on the summary. The arithmetic is pure and tested (`domain/intervals.ts`); the network and writes are `intervals/sync.ts`.
  - **How far back.** The first sync reaches back 30 days, 90 days, a year or, by default, **all** of it (everything since 2000), listed a year at a time and fetched newest first, with *Importing 120 of 640…* on the screen and the Cardio tab while it runs (the screen stays on for a long one). An import that is cut short keeps what came in and the next sync carries on: the range isn't marked done until it finishes, and only activities still missing fetch their streams. Choosing a longer range later backfills the difference. Each sync after the first looks a week before the last, so a late upload or a renamed activity still comes through. Deleting an imported activity in the app leaves it on intervals.icu and stops it coming back (`run_imports_skipped`). Disconnecting can keep or remove what was imported.
  - **Strava.** intervals.icu isn't allowed to pass on activities it got from Strava; they arrive as empty stubs, are skipped, and the settings screen says how many and to connect Garmin to intervals.icu directly instead.
- **Routines** (list icon): e.g. Bike Sprints, made of **blocks**: *intervals* (work / rest × rounds, e.g. 30 s on / 1:30 off × 8) or *steady* (e.g. 20:00). Same cycle and lock-in rules as the other tabs. Three routines are seeded.
- **Exercise catalogue**: *Add block* opens a searchable list of ~60 conditioning exercises in four groups (Machine, Bodyweight, Equipment, Outdoor; walking moved here from the strength catalogue), each with its usual shape (e.g. Assault Bike Tabata 20 s / 10 s × 8, Treadmill Run 30:00 steady). Picking one pre-fills the block form, which you can still tweak; + adds your own (name, category, usual shape). Blocks keep a copy of the name, so editing the catalogue never rewrites logged days.
- On the day screen, **tap a block to run it**: the timer runs work → beep → rest → beep → … automatically, keeps the screen awake, and schedules a notification for every switch so it still beeps with the screen locked. Each finished work interval is saved as a completed round; tap again to stop, and the next tap resumes from the rounds left. The block ticks itself at the end (long-press → reset progress / edit / remove).

### Rest timer (top right)

- Tap to start (default 3:00), tap again to cancel. **Long-press** to change the lengths (presets or ±15 s).
- Starts automatically whenever you tick a set, with the length chosen by what that tick finished:
  - **Rest** (3:00): between the sets of an exercise.
  - **Between exercises** (2:00): the tick that completed the exercise: you're walking to the next one, so it's shorter. It has a switch: off, that tick starts no timer (and ends one still running), on the watch as well, and the next rest is the one after the next exercise's first set. Its length is kept for when it is switched back on (`final_set_rest` in settings).
  - **Superset** (2:00): any tick inside a superset where the partner still has sets to go; the tick that finishes the whole pair uses the rest between exercises instead.
- **Rest per exercise, per workout.** Each exercise in a template can have its own rest between sets: ⋯ on it (on the day or in the template editor) → **Rest time**, or *Rest between sets* under its progression rule in the template editor (presets and ±15 s). It belongs to that exercise's place in that template, not to the movement: the same lift on a heavy day and a volume day rests differently, so neither another template nor a linked partner shares it (`syncLinked` leaves it alone), and it stays with the slot when variety swaps the exercise. It shows under the exercise's name (*Rest 1:30*). Its time replaces the plain rest; the last set takes the shorter of it and the rest between exercises (so 60 s curls stay 60 s, 4:00 squats still drop to 2:00 for the walk to the next one); a superset keeps the superset rest. Read at tick time, so a change mid-workout counts from the next set (`restSecondsFor` in `domain/ordering.ts`, unit-tested; `template_exercises.rest_seconds`, null = the default). An ad-hoc exercise on a day has no template row and uses the defaults, and tapping the timer by hand still starts the default. Migration v30 moved the short-lived per-exercise rest (v27) onto every template row of that exercise as its starting value; the CSV backup carries it on `template_exercise` rows.
- Un-ticking a set cancels a running rest timer (a stretch or cardio countdown is left alone).
- **Plays with the ringer switch off.** The audio session uses iOS's *playback* category (`playsInSilentMode`), which ignores the silent switch, and `mixWithOthers` so your music keeps going.
- While a timer runs the app loops a one-second silent track (`assets/sounds/silence.wav`). That keeps the audio session alive, and with it the countdown, when the app is backgrounded or the phone locked, so the tone sounds on time instead of on return. It stops the moment the timer does. Needs the `audio` background mode, which the expo-audio plugin adds to the standalone build.
- The silent track is **checked on every tick**: a call, another app grabbing the session or a decoder hiccup can stop it, and once it stops iOS suspends the app and the countdown freezes. A stopped player is restarted, and one that refuses to restart is thrown away and rebuilt.
- The scheduled notification stays as a fallback for the case where iOS suspends the app anyway (a call taking the audio session, Low Power Mode). With the ringer **on** you may hear both at once; notification sounds are muted by the silent switch, so with it off you hear only the in-app tone. On Android the alert channel asks for the **alarm stream** with audibility enforced and Do Not Disturb bypassed, which is the nearest thing to "ring whatever the phone is set to".
- **The countdown shows in the notification.** While the app is away, one notification rewrites itself every second (*"Superset rest · 1:48 left"*, *"Cat Cow · 0:38 left"*, with the step number for a multi-part sequence) so the time left is readable from the lock screen without opening anything. Its title is what is *running*; the alert at the end carries the *finished* message (*"Cat Cow done · Time is up."*) and replaces it. A timer that ends naturally lets its own alert fire (stopping it, or starting another, cancels what hasn't). It is silent and passive (no banner, no screen wake, ongoing on Android) and disappears the moment the timer ends or you come back to the app.
- **Alerts replace each other rather than stacking.** Each boundary alert is delivered under a fixed identifier, so a new one takes the place of the old one in the tray; passing a boundary clears the one before it, and returning to the app clears the lot: the screen is the timer at that point.
- Each alert plays on its own audio player (a reused expo-audio player that has reached the end ignores `play()` until an async seek lands, which silenced every tone after the first).
- Beeps and vibrates when done (also in silent mode). A local notification with the same **tone** (Beep / Chime / Bell / Alarm / Digital, chosen in the timer settings) fires when the app is closed or the screen is locked; if the app wakes after the deadline it completes quietly rather than beeping again. Custom notification tones need the standalone build: Expo Go plays the system default.

### Garmin watch

The workout on a Garmin watch (vívoactive 5): the rest that is running, with a buzz when it ends, the set that comes next with its weight and reps, and a button that ticks it. Weights, reps and exercises are changed on the phone. Android only.

- **On the watch** there is a small FreeFit app (`watch/`, Monkey C). Open it from the watch's app list at the start of the workout and leave it open.
  - While resting it shows the time left inside a ring that empties, and under it the next set. Intervals, stretches and cardio blocks count down there as well.
  - Otherwise it shows the set to do now ("82.5 kg × 8, set 2 of 4") and the exercise after it. In a superset the partners take turns.
  - **Upper button:** the set is done. It is ticked on the phone too, and the rest starts at once. For a timed set it starts the clock, which ticks the set when it runs out; pressing again stops early and logs the time done.
  - **Lower button:** takes the last tick back for the first eight seconds, else leaves the app. Opening it again carries on where it was.
  - **Swipe up or down:** the other exercises, to look at or to do out of order.
- **Installing it:** download [FreeFit.prg](https://github.com/nirrotem/FreeFit/releases/download/garmin-watch/FreeFit.prg) on a computer, connect the watch by USB, copy the file into `GARMIN/Apps` on it (replacing the old one) and unplug. The file disappears from the folder once the watch has taken it in.
- **On the phone** Garmin Connect has to be installed with the watch paired in it; FreeFit talks to the watch through it. Long-press the timer → **Garmin watch** switches it off, and says what is missing when nothing shows up, or that the app on the watch is an old one.
- **How they stay in step** (`domain/watchMessages.ts`, `watch/sync.ts`): the phone sends whole states, never changes to one: each timer once, as it starts, with the moment it started, and the day's workout whenever something in it changes. The watch counts down by itself, so it is right even when a message took two seconds, and it goes on, and buzzes, with the phone's screen off or the phone out of range. A tick on the watch counts there at once and is repeated until a workout comes back with it counted in, so nothing is lost while Android has FreeFit asleep: those sets are ticked, with the time they were done, when the app is next opened. A watch that opens the app mid-workout asks, and gets both.
- **Another model:** add its id to `watch/manifest.xml` and build for it in `watch/build.sh`. `.github/workflows/garmin-watch.yml` builds the app and runs its tests in Garmin's simulator, and on main publishes the file above.

### Stretches tab

- **Auto mode**: the bar above the list runs the routine hands-free, **out loud**. Every leg of the routine has the same shape, and nothing ever lands on top of anything else: the bell that ended the last hold is allowed to ring itself out, *then* the stretch's full name is spoken, *"Next, Saddle Archer (Shoulders), left side"*, however long it is, *then* *"three, two, one"*, *"Go"*, and the hold. A left & right stretch gets this twice, so the swap is a proper hand-over: bell → *"Swap sides"* → *"three, two, one"* → the other side, rather than being called out over the beep. Each stretch ticks itself as it finishes and it ends with *"Routine complete."* Tap the bar again to stop. A counted stretch is announced with its rep count and pauses the chain until you tap it done.
- **Play works before the day is locked in.** The bar sits above the faded routine too; pressing it locks the routine in and starts it, the same thing tapping one of its stretches does.
- **Stretch videos (trial):** Butterfly Pose, Seated Spinal Twist and Standing Quad Stretch are filmed. In Auto mode a square video sits above the list: still in the home pose while the stretch is named, moving into it during the count-in so it's there by "Go", a hold that loops for as long as the timer runs, and the way back out at the bell. Each leg (each side of a two-sided stretch) is three clips, in, hold and out, all starting and ending in the home pose, in `assets/stretch-videos/` (cut from one continuous take per stretch with ffmpeg: square crop, 480 px, no sound; holds play forwards then backwards so they loop without a jump). `components/StretchVideo.tsx` maps catalogue names to clips and plays them with expo-video, muted and mixing with other audio so the voice and bell carry on; three stacked players so a change of clip never flashes black. Filming guide: the "Stretch video trial: filming guide" doc.
- The voice can be switched off in the timer settings (long-press the timer → **Voice**); the beeps stay either way.
- **Counted stretches**: a stretch can be *reps* instead of a hold: it shows "30 reps per side · tap when done" and the tap is what completes it. Hamstring Flex is seeded that way (30 a side), with a minute of held hamstring stretch each side after it; any stretch can be switched between the two from its ⋯ menu or the catalogue form.
- **Stretch list**: a catalogue of ~100 stretches organised by **body part** (Neck, Shoulders, Chest, Back, Arms, Core, Hips, Glutes, Hamstrings, Quads, Calves & Feet, Full Body), filterable with chips in the picker and shown as a coloured dot on every row; + to add, ⓘ to edit. Each entry carries a **left & right** flag and a default hold (per side), which a new routine item starts with.
- **Routines** (list icon): e.g. Day 1 / Day 2 / Day 3, each a list of stretches picked from the catalogue with a hold time (tap to change it). Same cycle and lock-in rules as workouts, no progression.
- On the day screen, **tap a stretch to start its timer**; when it beeps the stretch ticks itself. A left & right stretch runs **half the time per side**: tap → left side → beep; tap again → right side → beep → ticked. The finished left side is remembered on the item, so cancelling part-way through the right side doesn't lose it. Long-press to change the time or remove; the checkbox still works by hand, and un-ticking the last one reverses the lock-in.

## Friends

The people button beside the plans button (top left of every tab) opens **Friends**. There is no
login and no email: the first time it opens, the phone registers a username (`athlete` and four
digits to start) and is handed a random key, which is kept in the iOS keychain
(`expo-secure-store`). Tap your name or @username to change either.

- **Add people by username.** They see a request and accept it; if they had already asked you,
  adding them back makes you friends straight away. Requests can be declined or cancelled, friends
  removed (⋯ on their card).
- **What is shared** is exactly the card at the top of the screen: sessions this week, the streak,
  kilos lifted and kilometres run this week, plus your three best estimated one-rep maxes
  (`src/db/repo/socialStats.ts`). Only accepted friends can read it. Nothing else of your training
  leaves the phone.
- **It stays current without opening Friends**: the phone uploads that summary when the app is
  put away and when it comes back after a while (`startStatsSync` in `src/social/api.ts`). A
  friend's card from an earlier week shows this week as nothing yet, and a streak whose last
  upload is older than yesterday shows as lapsed (`domain/socialWeek.ts`, unit-tested).
- **Delete my profile** (⋯ at the top) removes your name, username, friendships and numbers from
  the server. Opening Friends again later makes a fresh profile.
- Offline, or in a build with no server configured, the screen still shows your own card and says
  why the rest isn't there.

### The server (Cloudflare)

`server/` is a small Cloudflare Worker with a D1 (SQLite) database: `src/index.ts` is the whole
API, `schema.sql` the two tables. The key is stored only as its SHA-256, so a leaked database can't
be used to act as anyone. The free tier covers far more than a personal app needs.

Local, for the simulator (the app talks to `http://127.0.0.1:8787` in development builds):

```bash
cd server && npm install && npm run migrate:local && npm run dev
```

`npm test` (in another terminal) runs the end-to-end tests against it.

Deploying needs your own Cloudflare account, once:

```bash
cd server
npx wrangler login
npx wrangler d1 create freefit-social      # paste the database_id it prints into wrangler.toml
npm run migrate:remote
npm run deploy                             # prints https://freefit-social.<you>.workers.dev
```

Then put that URL in `app.json` under `expo.extra.socialApi` before building. (Deployed 2026-10-18 at `https://freefit-social.freefit-liamk.workers.dev`; with it set, development builds use the live server too.) A build without it
shows Friends as "not switched on in this build yet".

## Running (development)

```bash
npm install
npx expo start
```

Press `i` for the iOS Simulator, or scan the QR code with Expo Go on your phone.

## Building (EAS)

The project is linked to `@wakeforce/workout-tracker` on EAS. Profiles live in `eas.json`:

| Profile | What you get |
| --- | --- |
| `preview` | Internal-distribution build (ad-hoc on iOS) you install straight on your phone from the EAS link. |
| `preview-simulator` | Same, but an iOS Simulator `.app`. |
| `production` | Store-ready build. |

```bash
npx eas build --platform ios --profile preview
```

iOS internal builds need the phone's UDID registered on the Apple team (`npx eas device:create`), and the first
build will ask for your Apple login to generate the distribution certificate / provisioning profile.
Bundle ID is `com.liamkelly.workouttracker` (change in `app.json` before the first store submission if you want another).

## Getting changes onto the Android phone (this fork)

Every push to `main` runs `.github/workflows/android-apk.yml`, which picks the fastest way:

- **JavaScript only** (screens, logic, styling): published as an EAS Update to the `production` channel in
  about 2-3 minutes. The installed app downloads it on launch or when it comes back to the foreground, shows
  *Update ready · Restart*, and applies it at the next launch anyway. Needs the `EXPO_TOKEN` repository secret.
- **Native change** (a native package, a permission or plugin in `app.json`, the icon or name): the app's
  runtime version (a fingerprint, see `fingerprint.config.js`) no longer matches the newest APK, so a new APK
  is built and released with its `runtime.txt`; the app shows *New app version to install · Download*.

Pull requests run the tests and bundle the JavaScript, and build the APK only when the runtime changed.

Icons are generated from the logo, `assets/logo-source.png`, by `scripts/make-icons.py` (needs Pillow):
`python3 scripts/make-icons.py assets/logo-source.png assets` rewrites the iOS icon, the Android adaptive
layers, the splash and the favicon.

## Menus

Every ⋯ menu is one custom bottom sheet (`components/MenuHost.tsx`), not the platform's own. Android's
`Alert` only has room for three buttons, so a longer menu (picking a superset partner, say) used to
lose most of its options there. The sheet scrolls, marks destructive actions in red, dismisses on a tap
outside or the back button, and a menu that opens another one simply refills it.

## Layout

```
src/
  db/            SQLite migrations (PRAGMA user_version, idempotent steps), seed data, change bus (useLiveQuery), repositories
  domain/        categories, date helpers, template-cycle rule, exercise profiles, progression core (pure) + planner glue, linked-exercise history,
                 ordering (superset grouping, auto-order rotation, which rest a tick starts), unit tests
  timer/         app-wide countdown store (tones, haptics, local notification)
  watch/         the workout on a Garmin watch (see Garmin watch above)
  workout/       ticking sets and the rest that follows, from the screen or the watch
  run/           GPS run tracker (background location task, km announcements, lock-screen card)
  intervals/     intervals.icu sync (API key in the keychain, imports into runs)
  social/        Friends API client (registration key in the keychain, stats upload)
  state/         selected-date store shared by the tabs, first-run tips
  components/    reusable UI (cards, set rows, steppers, chips, timer button, drag-to-reorder list…)
  screens/       Day, Templates, TemplateEditor, ExercisePicker, ExerciseForm, Calendar, TimerSettings, Reorder,
                 StretchDay, StretchTemplates, StretchTemplateEditor, StretchPicker, StretchForm, StretchItemForm
  navigation/    three tabs (Workout, Stretches, Cardio) + stack/modal screens
modules/         garmin-watch: native module that talks to the watch through Garmin Connect
watch/           the FreeFit app on the Garmin watch (Monkey C)
server/          Friends API: Cloudflare Worker + D1 (see Friends above)
scripts/         icon generator
```
