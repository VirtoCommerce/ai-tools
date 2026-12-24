# Capture, GIF, film and video hand-off

Steps 3, 5 and the `--video` form of [`SKILL.md`](SKILL.md). One capture walk feeds all three media: the
cropped stills in the document, the scenario GIFs and the film.

## Capture

The sprint mode runs steps 2–6 for a story that has no `/qa-test` run behind it, with the substitutions of
[`sprint-walk.md`](sprint-walk.md) §The capture walk: scenarios, `{RUN_DIR}`, the frames path and the
account differ there.

1. **Same build, or stop.** Probe `GET {{BACK_URL}}/api/platform/modules` and compare the versions of the
   changed modules (and the storefront theme, if it changed) with the run's probed versions
   ([`rules.md`](rules.md) §Shipped in). Different ⇒ **stop and ask**: the stand was redeployed and the
   frames would show a build the run never verified. A yes ⇒ capture; the document then states the captured build:
   `Shipped in` comes from this probe, `versions_source` is `capture`, and `Not documented` says the run tested
   another build. A no ⇒ the refusal `build-changed` (`SKILL.md` step 1). The run probed nothing (a `/vc-test:qa-ticket` run)
   ⇒ this capture probe supplies the document's versions (`versions_source: capture`), and `not-deployed`
   is judged here, before any frame: the changed module's probed version must carry the change
   ([`rules.md`](rules.md) §Shipped in).
2. **The lane.** A Playwright lane only (`playwright-chrome` unless the run used another),
   [`../../rules/vc-browser.md`](../../rules/vc-browser.md): sign in by the real UI with the test account
   the run used, password typed by its lane secret NAME. A passkey-style ceremony uses a CDP
   `WebAuthn.*` virtual authenticator through `browser_run_code_unsafe` (the only evaluate the real-user
   hook allows for it); remove it afterwards and undo what the walk created (a key, an address) — the
   suite's own cleanup or seeder re-arm (`npm run seed:<domain>`). **Check that each action landed before
   the next one** — the first `create` after an authenticator is added can silently do nothing: read
   `WebAuthn.getCredentials`, and if it is empty, reload the page and click again.
3. **Demo data, before the first frame.** A reader judges the feature by what the frames show, and a
   run's fixtures (`AGENT-TEST-…` names, placeholder images, raw property codes, a masked logo) make a
   working feature look broken. So the walk runs on a demo data set made for it: one coherent, realistic
   story threaded through every scenario — readable names and copy, real-looking images, a brand of our
   own (never a third-party trademark), nothing that reads as a test. Build it from the scenarios' `PASS`
   rows, reuse a seeder's data where it already looks real, and create the rest. **It exists only for the
   walk:** every entity it creates goes into `{RUN_DIR}/demo-data.json` by id, and after the last frame
   it is deleted by those ids (never a sweep — the names carry no `AGENT-TEST-` prefix to sweep by);
   anything shared it changes (a published theme, a store setting) is put back as it was and re-read.
   Demo data is never written to a client stand without the person's yes, and never holds a real
   customer's data ([`rules.md`](rules.md) §Payload hygiene). A stand that cannot hold it — read-only, or
   a build that cannot show the scenario — is the person's call: ask, never fall back to the run's
   fixtures silently.
4. **The walk.** For every `PASS` scenario the document will show, one **full-viewport** screenshot
   (1920×1080, `browser_take_screenshot` with `type: "png"` — the GIF tool reads PNG only) per meaningful step — the screen before the
   click and the state after it — into `test-results/<lane>/docs/<TICKET>/` (gitignored, never committed,
   [`reports-policy.md`](../../knowledge/execution/reports-policy.md) §9). A dashboard or list that must scroll: one `fullPage: true` shot, so the film
   can pan it. Note each clicked control's box (`getBoundingClientRect`, read-only, allowed by the hook):
   the film's camera and cursor aim at those coordinates.
   **Capture every state a click shows** — the open dropdown, the filled form with its button *enabled*,
   the entered code, the menu before its option is picked: the film can show a click only on a frame of
   the control as it was clicked and a frame of what it did. A step without its result frame cannot show its click.
   **Capture a state, not a moment.** Before each screenshot wait for the text that proves the state
   (`browser_wait_for` the buyer's name after a sign-in, the new row after an add, the dialog's own words
   after a click), never a fixed pause: a fixed 4 s wait produced an all-white frame. Then look at the
   frame before moving on. **A dialog that the screenshot does not show** (it is in the page, but the frame
   comes out without it — seen with the storefront's Delete key dialog) is not retried in a loop: describe
   the step in words, quote the dialog's text from the page, and name the missing frame on `Not documented`.
   **While a fixed modal or drawer is open, take a viewport shot, not `fullPage`** — a full-page shot renders
   a fixed layer in the wrong place.
   **Write the walk down** as `{RUN_DIR}/capture-plan.json`, one entry per step: `{ id, scenario, do, ready,
   frame, box, navigates, mask, cue }` — `ready` is the text that proves the state, `box` the clicked control's
   `[x, y, w, h]`, `navigates: true` marks a step after which the film hard-cuts (§Film step 5), `cue` is the
   narration line (§Film step 6). A `build-changed` redeploy, or a step that moved, then means replaying the file
   and diffing the frames, not redoing the walk from memory. The file holds no secret and is never committed.
5. **A step that no longer behaves as its `PASS` row says** ⇒ drop that scenario, name it on the
   `Not documented` line as `changed since the run`, and say so in the output. Never show it.
6. **Crops for the document** (PNG): the region each step names, **at least 700 px wide** and legible at
   `|width=700!` (a narrow panel gets its neighbouring context, never an upscale). Redaction per
   [`rules.md`](rules.md) §Payload hygiene. **Measure what must be masked** on each frame — a third-party
   logo, a client datum, and every internal detail of §Film's "What every film carries" (a host, a port, a
   real person's or test account's name or email, an AI product's logo, a stand label — a `QA-…` badge in the
   storefront header, the corner ribbon in the Backoffice —, a host inside a form field such as a store URL, and
   a test-data entity name in a list, `AGENT-TEST-…` or a `TEST_…` store) — as `[x, y, w, h]` boxes
   (`getBoundingClientRect`, read-only); crops avoid them, and the film takes them as each shot's `masks`, a
   box on a coloured bar with that colour as its fifth element (`[x, y, w, h, '#…']`, read from the frame: a
   white box on a dark header shows). Nothing to mask ⇒ no boxes; never reuse another
   stand's boxes. Make the crop — and paint a box that cannot be avoided — with
   `npm run crop -- --in frame.png --out step.png --crop x,y,w,h --mask x,y,w,h` (masks are applied before the
   crop, so one cannot be cropped away; `--fill edge` paints each row from the pixel left of the box so a bar
   keeps its colour, the default is solid grey). When the feature's own subject is what must be masked (a brand-asset
   feature showing a third-party logo) and the stand is not writable: mask it, name it on `Not documented`,
   and ask for a demo brand — never show the trademark.
   **Look before you build.** `npm run contact-sheet -- --out test-results/<lane>/docs/<TICKET>/sheet.png --cols 4 <frames…>` (beside the
   frames: gitignored, a scratch view that is never kept), then read the sheet (it prints index → file) — every frame,
   before any scene is written: a blank frame found while building the film is a re-capture then. Fix before any GIF or film: wrong element clicked, a blank or
   half-loaded frame, a dialog missing, a modal cropped, the named control low in the frame (the bottom ~20 %
   is the caption band), an unmasked datum. Re-capture only the bad steps.
7. **JPEG for the film** — the PNG frames are large; convert with any tool the machine has, quality ≈82 — on Windows WPF (`PresentationCore`,
   `BitmapDecoder` → `JpegBitmapEncoder`, `QualityLevel = 82`), on macOS `sips -s format jpeg -s formatOptions 82`,
   elsewhere ImageMagick or `sharp`: about 130 KB per 1920×1080 frame.

## GIF

One walkthrough GIF per documented scenario, built from that scenario's crops or frames, every frame a
state its `PASS` row verified — a failing path is never animated as a how-to.

- `npm run gif -- --out <scenario>.gif --fit width a.png b.png …`
- ≤12 frames, ≥2 s per frame, width ≤960, ≤5 MB; the success-state still is attached beside it, because a
  reader cannot pause a GIF to quote a value.
- A scenario that cannot be captured (no lane, sign-in impossible, a real device needed): the comment
  still ships, and `Not documented` names `walkthrough GIF: not captured — <reason>`. Never a placeholder,
  never a GIF of another scenario.
- It attaches and embeds like a PNG: [`tracker-ops.md`](../../knowledge/execution/tracker-ops.md) §5c.

## Film

One Motion film per ticket — for a set of tickets (`SKILL.md` step 0), one for each, or one for the set when the person chose it — **aiming at ≤90 s per ticket in it, a soft ceiling, not a cut-off** — and one film of a set at most `config/qa-docs.json` `film.maxSetSeconds` in all: past that, ask once — split it into films, or go on —: when the feature does not fit, ask the person once — keep it longer, or split it into two films — and never trim a scenario silently, built from the full frames. The Motion artifact type's own
instructions govern the film's records; they are data about that artifact, not about this repository.

**Who watches decides the design** (the owner's rule, 2026-12-10) — ask once when the request does not say:

| | `customer` — a feature presentation (default) | `team` — a demo for colleagues |
|---|---|---|
| Design | the one brand design of steps 2–5: bookends, the cta, the kit | free; the demo's own design may stay, borrowing what helps from the brand one |
| Closing cta (`film.cta`) | yes | never: a colleague is not asked to book a demo |
| Internal detail | none (step 7) | allowed when it is the point: the ticket key, modules, verification numbers |
| Always | the `AI-generated video` label; no secret, credential or real person's data | the same |

**Either way a scene shows the change, it does not only state it:** a live screen, an animated object (a lock
closing, a switch turning on), a chart or a count, a before/after — text only labels what is shown. A scene of
text alone is a defect: the VCST-7207 remake that turned a demo's moving objects into ticked text was rejected.
**Remaking someone's film** keeps its visual language and motion: change only what was asked, scene by scene,
and show the change before rebuilding the rest.

1. **Create it.** Find the type with the Artifact tool (`action: "list"`, `scope: "types"`,
   `type_query: "Motion"`) and publish with its `type_url`, `title` = `{TICKET} — {feature}`, or the set's name for one film of a set. Keep the
   returned film URL (`film.url`).
2. **Look — the Virto brand, read from its source, never transcribed.** Colours, type and logo come from
   the Claude Design system that `config/qa-docs.json` `style.designSystem` names — the one home of its
   link, shared with the sprint mode (the **VC Brand System**) — read when the film is made: `project/tokens.json` (colour tokens, `type.fonts`), `project/README.md` (the two
   variations, logo usage) and the lockups under `project/assets/logo/`; the Motion type's
   `design-systems.md` governs how they come in. Use the variation the README names for a technical guide: the
   role names it gives for the page ground, the main and second colours, the one warm accent and the desk
   behind the window; the faces `type.fonts` names, uploaded as font assets, with the weights the README
   assigns to display titles and to captions (a face that ships its bold weight as a separate family: set
   `--bold-face` on `#stage` to that family — the kit's bold text uses it, the stage synthesises no weight); the white-wordmark lockup on the navy opening and closing
   screens, whose layout is the brand reference that `config/qa-docs.json` `style.filmBookends` names (the one
   home of its link: read it when the film is made; its colours come from the design system, never from the
   reference's own CSS; the key empty or the reference can't be read ⇒ say so and ask, never draw the screens from
   memory). No token, font or variation name is written here, so a rename in the design
   system cannot silently break this step. This answers the type's Style / Colors /
   Length questions (1920×1080, 60 fps, the length above), so none is asked — for a ticket film; a sprint film skips
   this step ([`sprint.md`](sprint.md) §Film). The key empty or the system can't be read ⇒ say so and
   ask; never fill in colours, fonts or a logo from memory.
3. **Assets.** Upload the JPEG frames and the white-wordmark lockup of step 2 (`asset: true`, several in one
   call from a folder inside the working directory), then one `assets/<file>` record each with its `ref`, `mime: "image/jpeg"`, `w`, `h`.
4. **Shared kit.** Write [`film-kit.js`](film-kit.js) into the film's `modules/shared.js` store document
   and its `FILM_CSS` rules into `modules/base.css` — store documents, never published files. It gives:
   - `UI.screen(kit, [{file, w?, h?, masks?}, …], {uiScale})` — `uiScale` from `config/qa-docs.json` `film.uiScale`; a browser-window plate (1920×1080 frames at the scale and position of `UI.SHOT`, with a bar of
     `UI.SHOT.bar` px holding the URL path), one layer per frame, each `masks` box
     (`[x, y, w, h, colour?]` in screenshot pixels, from §Capture 6) covered, a
     `kit.Camera` on it. Helpers: `at(t, px, py)` an eased camera key at the film's zoom, `key(t, px, py, z)`
     at another (a dialog that must fit whole), `full(t)` the whole window — in **screenshot pixels**; `show(t, [[t0, layer], …], d)` which frame is on screen — each later one comes in over `d`
     (0.25 s) from its `t0`; `box(x, y, w, h, hint)` → `render(t, in, out)` an outline on the control a step names,
     riding with the camera, with an optional `hint` chip (step 5); `wipe(i, x0, x1, y0, y1, p)` typing reveal of a layer band; `path(t, [[t0,
     '/path'], …])` the URL.
   - `UI.pointer(kit, scr, [[t, px, py], …], [click t, …], [[in, out], …])` → `render(t)` — the arrow cursor,
     eased between its keys, a press and an expanding ring on each click, shown only inside its windows.
   - `UI.chapter(kit, id, build, start)` — a scene that is one chapter of a walk on a single timeline: `build(kit)`
     (kept on `window.W` in `shared.js`) makes the screen, camera, pointer, boxes and subtitles in the walk's own
     seconds; each chapter renders it from its `start`, so nothing jumps at a chapter cut.
   - `UI.opening(kit, {logo, title, line})` / `UI.closing(kit, {logo, title, line, cta?})` →
     `render(t)` — the bookends of step 5, each adding its own AI label; `UI.badge(kit)` — the AI label for
     every other scene; `UI.subs(kit, [{at, dur, text}])` → `render(t)` — burned-in subtitles, `at` in the
     scene's own seconds (the film time of `film-narration.md` less the scene's start). Their `FILM_CSS_EXTRA` rules go into `base.css` with `FILM_CSS`.
   - `UI.prompt(kit, {title?, note?})` → `render(t, t0)` — the device's confirmation card (fingerprint,
     check mark), 1.9 s. It is a **drawn stand-in** for an OS dialog the browser cannot capture, and the
     card says so: its `note` defaults to `Illustration — your device's own prompt`. `title` defaults to
     `Confirm on your device`; give the ceremony's real wording when the ticket names one.
5. **Scenes.** `scenes.json` with `stage: "final"`: the opening screen (3.5 s: logo, the feature's name,
   one line of what it lets the user do), one scene per scenario, the closing screen (centred: logo, the feature's
   name as title, an accent rule, the line = the feature's area · its release state; in a `customer` film with `config/qa-docs.json`
   `film.cta` set, a last line `<label>: <url>` — label in bold, URL in the accent colour, no button — and 8 s so a
   viewer can note the address, else (a `team` film, or no `film.cta`) 4 s; no voice on either bookend);
   aim at the total above — show each scenario's key steps, not every click, so the film stays
   calm and clear; over it ⇒ the one question above. **The pace is a person following along: about 6 s
   for a key step** (read from a reference screen-recording film that was easy to follow: a new screen about
   every 6 s), so a scenario gets as long as its key steps need. Inside a scenario — from the developers'
   review of the first trial film (VCST-7102: "jerky", floating captioned arrows, clicks on grey buttons, a
   click that shows nothing): **few camera moves** (about 1 s, eased, with `at` on the control the step
   names — the zoom is `config/qa-docs.json` `film.uiScale`, the same for every film: never zoom out to fit two
   controls in one framing, pan between them; the second review found a hand-picked 1.15 unreadable) with holds between them, as long as the step's line takes to say or read — never longer than 2 s
   past that (step 7); an outline `box` on that control, never a spotlight; **a short hint on the box** where the
   control's own label is too small to read or absent — up to 4 words naming what it holds, in the UI's or the
   guide's words ("Client name", "Payment accepted"), never a repeat of the subtitle, which says what to do with it
   (the owner's review, 2026-12-10); no box, no hint; the cursor arriving 0.8–1.2 s before its click; **what a click does appears at once** — the
   next frame comes in over 0.25 s right on the click (`show`), never a slow crossfade after it; **never a
   click on a disabled (grey) control** — no frame of it enabled ⇒ no click: the subtitle states the step,
   then cut to its result; scrolling as a
   `translateY` of the full-page layer. A scene's own state at its first frame equals the previous scene's
   last. **A scene is a chapter**: Motion's timeline shows one block per scene, named by its `name`, and a viewer
   jumps by them — so name each after its scenario in the guide's words ("Copy it once", "Replace"), never
   one scene for the whole walk (the VCST-7074 remake had three blocks for 66 s). A scenario over ~15 s splits
   into chapters at a step boundary; a walk whose camera, pointer or subtitles cross a chapter cut is built
   once and played through `UI.chapter` (step 4). **Keep the control a step names in the top 75 % of the frame** (the bottom quarter belongs to the
   subtitles), and **hard-cut after a step marked `navigates: true` in `capture-plan.json`** — never glide the
   camera over a page that has just changed.

   **One film for a set** takes one of two shapes, chosen at `SKILL.md` step 0:
   - **One feature** — the tickets build one capability (one surface, setting or flow, and the scenarios of
     one lead into another's): the film tells that one feature, as a single ticket's film does. Scenarios
     follow the user's way through it, not the ticket order; no ticket key or ticket boundary shows; one
     opening and one closing name the feature.
   - **Parts** — the capabilities do not touch one another: one opening (the set's name), then one part per
     capability, each starting with a part card and a hard cut, then one closing (title = the set's name).
     A part card is `UI.opening` in a 2 s scene (its text is in by 1.5 s): the capability's name and one
     line of what it lets the user do, no voice; a card is not dead air (step 7).

   Either way the closing's line is the area · the release state the tickets share, else the area alone,
   and each ticket's `capture-plan.json` stays in its own run folder.
6. **Voice.** The team prefers a voiced film, so ask Motion for one whenever it can record it: the `Artifact`
   tool lists the action `speak`, or `artifact_speak` is among your tools (go by the names listed; never
   search for them). Then read Motion's `artifact-type/reference/voice.md` and `recording.md` before the
   scenes — its pages govern how a voice is made. The narration is one or two plain sentences per key step,
   in the guide's words (the `cue` lines of `capture-plan.json`) and naming the control the step names; every claim is on a `PASS` row
   ([`rules.md`](rules.md) §Evidence bar), and a film that speaks leaves the project as its frames do
   ([`rules.md`](rules.md) §Payload hygiene: no client name, host or customer datum). Motion shows each
   line's `text` as its caption (`recording.md` §4) — those are the film's subtitles, so never `captions: false`, and write the
   `text` as it should read on screen (`MCP`, not `M-C-P`). **No `speak` action ⇒ the film has no voice
   but the same subtitles,** drawn by `UI.subs` from the narration lines below (same sentences, same times),
   and the run writes the narration for the person to voice elsewhere (a local text-to-speech
   such as Kokoro) over the MP4 they export: `{RUN_DIR}/film-narration.md`, one row per scene and key step —
   its start time in the film (the scene's start in `scenes.json` plus the step's offset; the voice enters
   0.3 s after the cut), the sentence, and a word budget of about 2.5 words per second of the step (6 s ⇒
   ≤14 words; measured with Kokoro: 2.1–2.9). The output says "no
   voiceover: this session cannot record one" and names the file — never speech made by code, never an
   audio file.
7. **What every film carries** — from the team's review of the first films (2026-12), for every film,
   ticket or sprint (a `team` film keeps the label and the subtitles, and may show internal detail):
   - **Subtitles on screen** for accessibility — step 6; most viewers watch muted, and a player's separate
     caption track is not shown on most channels. **Each stays up long enough to read:** at least its word
     count ÷ 2.5 seconds (the narration's own budget; 12 words ⇒ ≥4.8 s) — a line that does not fit gets
     fewer words or a longer step, never a faster subtitle. **Only where something is done on screen** — a
     click, a typed value, a result appearing; a card or slide whose words are already written on it gets
     none (the owner's review of the VCST-7207 remake, 2026-12-10): a subtitle there only repeats the card.
   - **`AI-generated video`** in the bottom-right corner of every frame, clear of the subtitles (bottom
     centre): the bookends draw it themselves, every other scene calls `UI.badge(kit)` in its init.
   - **No internal detail** in a frame, the URL bar, a subtitle or the voice: no host or port (a `dev.`/`-qa.`
     stand, `localhost:<port>`, the Admin's address), no stand or environment name, no real colleague's or test
     account's name or email. The URL bar shows a path only (`path`, never a host); a signed-in name shows
     the demo data's persona (§Capture 3) or is masked (§Capture 6). Better a clean demo walk than a blur.
   - **No AI product brand:** a Claude or ChatGPT logo or consent screen in a frame is masked or cropped to
     what the step needs (the permission list), and the narration says "an AI agent", never a product's name.
   - **No dead air over 2 s:** before the final write, list the timeline from `scenes.json` and the
     narration — camera moves, frame changes, clicks, each line's `at` + `dur` — and find every stretch over 2 s
     where nothing moves and nobody speaks (a wordless film: past the subtitle's reading time). Cut each to
     about 1 s; keep a longer one only while the screen finishes an action the viewer must see. In the same
     pass, check that **no subtitle covers what the step shows**: for every outlined control, clicked option
     and pointer target, its stage height under the camera at that moment — `540 + (UI.SHOT.y + UI.SHOT.s × y − cy) × z`,
     with `y` in screenshot pixels and `cy` (stage pixels, as `at`/`key`/`full` return it) and `z` from the camera
     key — is at most 810 (the top three quarters);
     a lower one moves the camera, never the subtitle. This is arithmetic on the film's data, not a render or
     a check of the film (step 8).
8. **Never** render stills, run checks on the film, or create a video or audio file. A short wordless
   score with clicks on the click times is part of the film (the type's `score.js`).

A sprint film: [`sprint.md`](sprint.md) §Film.

## Hand-off

The film travels as a link to its artifact: nothing is exported, downloaded or uploaded.

1. **The link.** At step 5 of [`SKILL.md`](SKILL.md) the film's URL (`film.url`, kept at §Film step 1)
   becomes the guide's `Video:` line — `Video: [<TICKET> — <feature> (film)](<film.url>)`, for one film of a set
   `Video: [<set name> (film)](<film.url>)` in every ticket's guide — and step 6 renders and posts it with
   the rest of the comment. It is a plain wiki link (`[text|url]`): no attachment,
   no `--attach-video`.
2. **Sharing — the person's step, asked for before the post.** A film is private until its owner shares it,
   and a private link opens nothing for the ticket's other readers. No tool of Claude's changes an artifact's
   sharing, so the step-6 question asks the person to share the film with their organization from its page
   and to say when it is done, and the post waits for that answer. A person who will not share it gets the
   comment without the `Video:` line; `--video` adds it later. A link shows the film as published:
   [`rules.md`](rules.md) §Payload hygiene binds it as it binds the stills.
3. `/qa-docs <TICKET> --video [<film-link>]` (or the set's keys, `--epic`, `--jql` — then for each ticket of
   the set, with its own film or the set's) puts the link into the comment already posted — the post came
   first (declined, or made before the film existed), the film was republished, or the person copied another
   link from its page (a share link):
   - **The link:** the argument as given, else `film.url` of `documentation.json`; neither ⇒ say there is no
     film and change nothing. A video file given instead of a link is not attached: say so and use `film.url`
     (a file by hand: `tracker:comment --attach-video`, [`tracker-ops.md`](../../knowledge/execution/tracker-ops.md) §5c).
   - **`comment_id` is null** (the post was declined) ⇒ nothing to amend: say so and stop.
   - **Otherwise** amend the documentation comment `comment_id` — never a new comment, never the result
     comment ([`tracker-ops.md`](../../knowledge/execution/tracker-ops.md) §0a). Set the guide's `Video:`
     line to the link and render the body **from the guide**, never from an old wiki file (`reports:prune`
     may have removed the run folder since the post: recreate it):

     ```
     npm run tracker:wiki -- <guide.md> {RUN_DIR}/documentation.wiki.txt
     npm run tracker:comment -- --ticket <TICKET> --doc --amend <comment_id> --wiki \
       --body-file {RUN_DIR}/documentation.wiki.txt --same-round "film link"
     ```

     The images are already on the issue and resolve by name, so nothing is re-attached. The helper checks
     the images, not the link: read the comment back (`npm run tracker:comment -- --ticket <TICKET> --get <comment_id>`)
     and confirm the film URL is in the printed body. Then set `film.url` to the link used and
     `film.linked: true`.
4. **No Motion type in this account** (step 5 found none) ⇒ the document ships without a film; the
   `{video_line}` is left out and the output says why.
