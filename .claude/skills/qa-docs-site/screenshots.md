# Screenshots — reuse or capture, then annotate (step 6)

A page shows one picture per screen of a procedure. Decide for each step that needs one.

## 1. Reuse first

Candidates: `/qa-docs` frames and crops of the ticket (`test-results/**/docs/<TICKET>/`, the run's
`screenshots/`). A frame is reused only if **all** hold:

- **The right interface and design.** The site's user guide shows the classic (AngularJS) back office;
  a frame of another UI is used only on a page about that UI.
- **The released build.** Not a PR build whose labels changed later — compare its labels with the
  bundle's UI strings.
- **No test data.** No `AGENT-TEST-`, `QA`, `test`, `demo123`, stand host, environment banner, ticket key,
  internal user or org name, email, id or GUID in view.
- **Nothing secret.** No key, token, password, hash or connection string — even partly. A value the UI
  shows once (a new key) is masked; a hint may stay.
- **Realistic, own data.** Names and products look real but belong to nobody: no customer, brand,
  trademark or copyrighted image, no real person's name or face.
- **Clean.** No error toast, devtools, cursor, half-open menu, scrollbar artefact.

Fails one ⇒ capture anew. Record the decision per frame in `docs-site.json`.

## 2. Capture

- A Playwright lane per [`../../rules/vc-browser.md`](../../rules/vc-browser.md) (`playwright-edge` for the
  back office, `playwright-chrome` for the storefront); one lane, never one a running agent holds — then
  take another free lane.
- A stand that runs **the released version** of the change (main: the newest; a Stable page: that
  line's stand, when one exists — otherwise main's frame if the screen is identical).
- Viewport 1920×1080, browser zoom 100 %, the default theme and English UI.
- Data: an account, user or entity named like real data (e.g. a "Mary Johnson" user, a "Store
  integration" key), created for the capture following [`../../rules/test-data.md`](../../rules/test-data.md)
  (seed by `/qa-seed-data` when a whole set is needed). It carries no `AGENT-TEST-` prefix, so it is
  tracked by id instead: the exception and its clean-up are the Demo data rule of [`SKILL.md`](SKILL.md) §Rules.
- Capture the element or the blade group, not the whole desktop; crop to what the step talks about
  plus enough frame to find it.

## 3. Mask

Cover any value that must not be shown (a newly shown key) with a flat fill in the field's own
background colour, leaving the field's frame; never blur (blur can be reversed on short strings).
Re-open the result and look — the instrument is the picture, not the script's log.

## 4. Numbered markers

The site marks the control each step names with an orange numbered circle whose number is the step
number. Recipe (PowerShell + `System.Drawing`, no extra install):

```powershell
Add-Type -AssemblyName System.Drawing
function Add-Marker($img, [int]$n, [int]$cx, [int]$cy, [int]$r = 16) {
  $g = [System.Drawing.Graphics]::FromImage($img); $g.SmoothingMode = 'AntiAlias'
  $g.FillEllipse((New-Object Drawing.SolidBrush([Drawing.Color]::FromArgb(70,0,0,0))), $cx-$r+2, $cy-$r+3, 2*$r, 2*$r)   # shadow
  $rect = New-Object Drawing.Rectangle(($cx-$r), ($cy-$r), (2*$r), (2*$r))
  $grad = New-Object Drawing.Drawing2D.LinearGradientBrush($rect, [Drawing.Color]::FromArgb(0xFC,0x9B,0x3F), [Drawing.Color]::FromArgb(0xF6,0x88,0x1F), 90)
  $g.FillEllipse($grad, $rect)
  $g.DrawEllipse((New-Object Drawing.Pen([Drawing.Color]::White, 3)), $rect)                                              # white ring
  $f = New-Object Drawing.Font('Segoe UI', [single]($r*0.95), [Drawing.FontStyle]::Bold, [Drawing.GraphicsUnit]::Pixel)
  $sf = New-Object Drawing.StringFormat; $sf.Alignment = 'Center'; $sf.LineAlignment = 'Center'
  $g.DrawString("$n", $f, [Drawing.Brushes]::White, [Drawing.RectangleF]::new($rect.X, $rect.Y+1, $rect.Width, $rect.Height), $sf)
  $g.Dispose()
}
```

Place the circle just outside the control's top-left or right edge, never covering its label. Get the
control's box from the lane (`browser_evaluate` → `getBoundingClientRect()`) at capture time and
scale it by the crop.

## 5. Files

`media/<page>-<what>.png` next to the page, PNG, ≤ ~300 KB (re-encode if larger). Screenshots are not
committed to this repo ([`../../rules/reports.md`](../../rules/reports.md) §9) — they live in
`{WORK}/media/` until the PR carries them.
