// qa-docs film kit — written into a Motion film's modules/shared.js store document (append the
// FILM_CSS rules to the film's modules/base.css). Never published as a file: a film owns no files.
// Source: the VCST-6121 "Sign in with a passkey" film, 2026-10-30; pointer, box and show from the VCST-7102 trial
// film, 2026-12-10, after the developers' review. See media.md §Film.
// Shots: {file, w?, h?, masks?: [[x, y, w, h, colour?], …]} — mask boxes in screenshot pixels, measured per stand;
// the colour is what lies around the box (a white box on a dark header shows), default the ground colour.
// UI.pointer is the cursor over a UI.screen. Every film also takes UI.badge / UI.subs / UI.opening / UI.closing (end of file) and FILM_CSS_EXTRA.

// eslint-disable-next-line no-unused-vars
const FILM_CSS = ".desk { position:absolute; inset:-1920px; background:color-mix(in srgb, var(--ground) 94%, var(--second)) }\n.scr-win { position:absolute; border-radius:16px; overflow:hidden; background:var(--ground); box-shadow:0 30px 80px rgba(0,0,0,.16), 0 0 0 1px color-mix(in srgb, var(--second) 12%, transparent) }\n.scr-bar { height:40px; display:flex; align-items:center; gap:9px; padding:0 18px; background:color-mix(in srgb, var(--ground) 92%, var(--second)) }\n.scr-bar i { width:12px; height:12px; border-radius:50%; background:color-mix(in srgb, var(--ground) 72%, var(--second)) }\n.scr-url { margin-left:18px; width:520px; height:26px; border-radius:13px; background:var(--ground); font-size:15px; line-height:26px; padding:0 14px; color:color-mix(in srgb, var(--second) 65%, var(--ground)); white-space:nowrap }\n.scr-view { position:relative; overflow:hidden }\n.scr-layer { position:absolute; left:0; top:0; overflow:hidden } .scr-layer img { display:block }\n.scr-mask { position:absolute; border-radius:6px; background:var(--ground) }\n.scr-box { position:absolute; border-radius:8px; outline:3px solid var(--main); outline-offset:2px; background:color-mix(in srgb, var(--main) 8%, transparent); opacity:0; z-index:30 }\n.scr-hint { position:absolute; padding:.15em .5em; border-radius:.35em; background:var(--main); color:var(--ground); font-family:var(--bold-face, inherit); line-height:1.3; white-space:nowrap; opacity:0; z-index:31 }\n.ptr-ring { position:absolute; left:-30px; top:-30px; width:60px; height:60px; border-radius:50%; border:4px solid var(--main); opacity:0 }\n.ptr-arrow { fill:var(--ground); stroke:var(--second); stroke-width:2.5; stroke-linejoin:round }\n.pr-dim { position:absolute; inset:0; background:color-mix(in srgb, var(--second) 45%, transparent) }\n.pr-card { position:absolute; left:660px; top:260px; width:600px; height:500px; border-radius:28px; background:var(--ground); box-shadow:0 30px 90px rgba(0,0,0,.25); display:flex; flex-direction:column; align-items:center; justify-content:center; gap:22px }\n.pr-title { margin:0; font-size:32px; font-weight:700; text-align:center; width:500px } .pr-note { margin:0; font-size:24px; color:color-mix(in srgb, var(--second) 60%, var(--ground)) }\n.pr-fill { fill:var(--main) } .pr-arc { fill:none; stroke:var(--accent); stroke-width:9; stroke-linecap:round; stroke-dasharray:1 1 } .pr-ok { fill:none; stroke:var(--ground); stroke-width:14; stroke-linecap:round; stroke-linejoin:round; stroke-dasharray:1 1 }";

window.UI = window.UI || {};

// A browser window holding real screenshots (1920x1080 at 0.75), with a camera, layers, outline boxes.
// o.uiScale = config/qa-docs.json film.uiScale: how many times its real size the captured UI shows while a step is on
// screen; `at` aims the camera at that zoom (uiScale / 0.75), the same for every film, so no film picks its own.
// The desk is wider than the stage (FILM_CSS), so a camera off centre never shows its edge.
UI.SHOT = { x: 240, y: 155, s: 0.75, bar: 40 };
UI.screen = function (kit, shots, o) {
  if (!o || !(o.uiScale > 0)) throw new Error('UI.screen: pass { uiScale } from config/qa-docs.json film.uiScale');
  const S = UI.SHOT, W = 1920 * S.s, H = 1080 * S.s, Z = o.uiScale / S.s;
  const layers = shots.map(function (f, i) {
    const w = (f.w || 1920) * S.s, h = (f.h || 1080) * S.s;
    return '<div class="scr-layer scr-l' + i + '" style="width:' + w + 'px;height:' + h + 'px;opacity:0">' +
      '<img src="' + kit.assets.url(f.file) + '" style="width:' + w + 'px;height:' + h + 'px" alt="">' +
      (f.masks || []).map(function (m) {
        return '<div class="scr-mask" style="left:' + m[0] * S.s + 'px;top:' + m[1] * S.s + 'px;width:' + m[2] * S.s + 'px;height:' + m[3] * S.s + 'px' + (m[4] ? ';background:' + m[4] : '') + '"></div>';
      }).join('') + '</div>';
  }).join('');
  const root = kit.h('<div class="scr-cam" style="position:absolute;inset:0"><div class="desk"></div>' +
    '<div class="scr-win" style="left:' + S.x + 'px;top:' + (S.y - S.bar) + 'px;width:' + W + 'px">' +
    '<div class="scr-bar"><i></i><i></i><i></i><span class="scr-url"></span></div>' +
    '<div class="scr-view" style="height:' + H + 'px">' + layers + '</div></div></div>');
  kit.stage.append(root);
  const cam = new kit.Camera(root);
  const view = root.querySelector('.scr-view');
  const L = shots.map(function (_, i) { return root.querySelector('.scr-l' + i).style; });
  const url = root.querySelector('.scr-url');
  const win = root.querySelector('.scr-win').style;
  function pt(px, py) { return [S.x + px * S.s, S.y + py * S.s]; }
  return {
    root: root, cam: cam, L: L, view: view, url: url, win: win, pt: pt, z: Z,
    // at: a camera key on (px, py) at the film's zoom; key: at another zoom (a dialog that must fit whole).
    at(t, px, py) { const p = pt(px, py); return { t: t, cx: p[0], cy: p[1], z: Z, ease: kit.eio }; },
    key(t, px, py, z) { const p = pt(px, py); return { t: t, cx: p[0], cy: p[1], z: z, ease: kit.eio }; },
    full(t) { return { t: t, cx: 960, cy: 540, z: 1, ease: kit.eio }; },
    // seq: [[t0, layer], …] — the first layer shows at once, each later one comes in over d s (0.25) at its t0:
    // put t0 on the click that caused it. After a step marked navigates: true, d = 0.01 (a hard cut).
    show(t, seq, d) {
      const dd = d || 0.25;
      L.forEach(function (s) { s.opacity = 0; s.zIndex = 0; });
      for (let k = 0; k < seq.length; k++) {
        const e = seq[k], next = seq[k + 1];
        if (k > 0 && t < e[0]) break;
        const s = L[e[1]];
        s.zIndex = k + 1;
        s.opacity = k === 0 ? 1 : kit.eo(kit.seg(t, e[0], e[0] + dd));
        if (next && t >= next[0] + dd) s.opacity = 0;
      }
    },
    // An outline box on the control a step names, in screenshot pixels; it rides with the camera. render(t, in, out).
    // hint (optional): up to 4 words naming what the box holds, in the UI's or the guide's words; a chip above the box
    // (below it when the box is at the top edge), sized to read 28 px at the film's zoom.
    box(x, y, w, h, hint) {
      const el = kit.el('div', { class: 'scr-box', style: 'left:' + (x * S.s) + 'px;top:' + (y * S.s) + 'px;width:' + (w * S.s) + 'px;height:' + (h * S.s) + 'px' });
      view.append(el);
      let tip = null;
      if (hint) {
        const fs = 28 / Z, up = y * S.s > fs * 2.2;
        tip = kit.el('div', { class: 'scr-hint', style: 'left:' + (x * S.s) + 'px;font-size:' + fs.toFixed(2) + 'px;' +
          (up ? 'bottom:' + (H - y * S.s + 6) : 'top:' + ((y + h) * S.s + 6)) + 'px' });
        tip.textContent = hint;
        view.append(tip);
      }
      return { render(t, a, b) {
        const o = kit.eo(kit.seg(t, a, a + 0.35)) * (1 - kit.ei(kit.seg(t, b, b + 0.3)));
        el.style.opacity = o; el.style.transform = 'scale(' + (1.05 - 0.05 * kit.eo(kit.seg(t, a, a + 0.45))) + ')';
        if (tip) tip.style.opacity = o * kit.eo(kit.seg(t, a + 0.15, a + 0.5));
      } };
    },
    wipe(i, x0, x1, y0, y1, p) { const w = shots[i].w || 1920, h = shots[i].h || 1080; L[i].opacity = p > 0 ? 1 : 0; L[i].clipPath = 'inset(' + y0 * S.s + 'px ' + (w - (x0 + (x1 - x0) * p)) * S.s + 'px ' + (h - y1) * S.s + 'px 0px)'; },
    path(t, list) { let s = list[0][1]; list.forEach(function (e) { if (t >= e[0]) s = e[1]; }); if (url.textContent !== s) url.textContent = s; },
  };
};

// The arrow pointer over a UI.screen. keys: [[t, px, py], …] in screenshot pixels (eased moves between them);
// clicks: [t, …] — a press dip and a ring that expands; vis: [[in, out], …] — when it is on screen.
UI.pointer = function (kit, scr, keys, clicks, vis) {
  const el = kit.h('<div style="position:absolute;left:0;top:0;width:0;height:0;z-index:40"><div class="ptr-ring"></div>' +
    '<svg width="34" height="40" viewBox="0 0 34 40" style="position:absolute;left:-3px;top:-2px;overflow:visible"><path class="ptr-arrow" d="M3 2 L3 32 L11 25 L17 38 L23 35 L17 23 L28 23 Z"/></svg></div>');
  kit.stage.append(el);
  const ring = el.querySelector('.ptr-ring').style;
  return { render(t) {
    let a = keys[0], b = keys[0];
    for (let i = 0; i < keys.length; i++) { if (t >= keys[i][0]) { a = keys[i]; b = keys[i + 1] || keys[i]; } }
    const p = b === a ? 1 : kit.eio(kit.seg(t, a[0], b[0]));
    const c = scr.cam.at(t), q = scr.pt(a[1] + (b[1] - a[1]) * p, a[2] + (b[2] - a[2]) * p);
    const x = (q[0] - c.cx) * c.z + 960, y = (q[1] - c.cy) * c.z + 540;
    let dip = 1, ro = 0, rs = 0.4;
    clicks.forEach(function (ct) { const u = t - ct; if (u >= -0.08 && u < 0.14) dip = 0.82; if (u >= 0 && u < 0.5) { ro = 1 - u / 0.5; rs = 0.4 + u * 1.6; } });
    let o = 0;
    (vis || [[keys[0][0] - 0.3, Infinity]]).forEach(function (v) { o = Math.max(o, kit.eo(kit.seg(t, v[0], v[0] + 0.3)) * (1 - kit.ei(kit.seg(t, v[1], v[1] + 0.3)))); });
    el.style.transform = 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px) scale(' + dip + ')';
    el.style.opacity = o; ring.opacity = ro; ring.transform = 'scale(' + rs + ')';
  } };
};

// The device's own confirmation prompt (drawn: the OS dialog cannot be captured).
UI.prompt = function (kit, opts) {
  const o = opts || {};
  const title = kit.esc(o.title || 'Confirm on your device');
  const note = kit.esc(o.note || 'Illustration — your device’s own prompt');
  const { seg, eo, ei, eob } = kit;
  const arcs = [24, 44, 64, 84].map(function (r) {
    const a0 = -200 * Math.PI / 180, a1 = 20 * Math.PI / 180;
    return '<path class="pr-arc" pathLength="1" d="M' + (r * Math.cos(a0)).toFixed(1) + ' ' + (r * Math.sin(a0)).toFixed(1) + ' A' + r + ' ' + r + ' 0 1 1 ' + (r * Math.cos(a1)).toFixed(1) + ' ' + (r * Math.sin(a1)).toFixed(1) + '"/>';
  }).join('');
  const root = kit.h('<div style="position:absolute;inset:0;opacity:0"><div class="pr-dim"></div>' +
    '<div class="pr-card"><svg width="200" height="200" viewBox="-110 -110 220 220"><circle class="pr-fill" r="104"/><g class="pr-print">' + arcs + '</g>' +
    '<path class="pr-ok" pathLength="1" d="M-44 2 L-12 34 L48 -30"/></svg>' +
    '<p class="pr-title">' + title + '</p><p class="pr-note">' + note + '</p></div></div>');
  kit.stage.append(root);
  const dim = root.querySelector('.pr-dim').style, card = root.querySelector('.pr-card').style;
  const fill = root.querySelector('.pr-fill').style, print = root.querySelector('.pr-print').style, ok = root.querySelector('.pr-ok').style;
  const as = [].slice.call(root.querySelectorAll('.pr-arc')).map(function (e) { return e.style; });
  return {
    render(t, t0) {
      const u = t - t0;
      root.style.opacity = u < 0 || u > 2 ? 0 : 1;
      const out = ei(seg(u, 1.6, 1.9));
      dim.opacity = eo(seg(u, 0, 0.3)) * (1 - out);
      const k = eob(seg(u, 0, 0.4), 1.5);
      card.opacity = Math.min(1, k * 1.5) * (1 - out);
      card.transform = 'translateY(' + ((1 - k) * 30 + out * 20) + 'px) scale(' + (0.94 + 0.06 * k) + ')';
      as.forEach(function (s, i) { s.strokeDashoffset = 1 - eo(seg(u, 0.4 + i * 0.12, 0.9 + i * 0.12)); });
      fill.transform = 'scale(' + eob(seg(u, 1.0, 1.3), 1.6) + ')';
      print.opacity = 1 - eo(seg(u, 1.0, 1.15));
      ok.strokeDashoffset = 1 - eo(seg(u, 1.15, 1.45));
    },
  };
};

// A chapter: one scene of a walk that runs on one timeline across several scenes. build(kit) makes the walk —
// UI.screen, its camera, UI.pointer, boxes, UI.subs — on the walk's own seconds and returns { render(t) }; each
// chapter builds it and renders it from its own start, so camera, pointer and subtitles run on across the cut.
// In a scene module: UI.chapter(kit, 'replace', W.walk, 31.2); the chapter's dur in scenes.json = next start - start.
UI.chapter = function (kit, id, build, start) {
  kit.scene(id, { init(k) { this.w = build(k); }, render(t) { this.w.render(start + t); } });
};

// ---- Every film (media.md §Film, "What every film carries"). Append FILM_CSS_EXTRA to modules/base.css too.
// Bookend layout from the brand reference that config/qa-docs.json style.filmBookends names; colours are the
// design-system variables the film already sets (--second navy, --accent the warm lead), never literals.
// eslint-disable-next-line no-unused-vars
const FILM_CSS_EXTRA = ".ai-badge { position:absolute; right:58px; bottom:28px; font-size:22px; letter-spacing:.02em; padding:6px 20px; border-radius:99px; color:color-mix(in srgb, var(--ground) 80%, transparent); background:color-mix(in srgb, var(--second) 55%, transparent); border:1px solid color-mix(in srgb, var(--ground) 28%, transparent); z-index:50 }\n.subs { position:absolute; left:50%; bottom:92px; transform:translateX(-50%); max-width:1360px; text-align:center; z-index:40 }\n.subs p { display:inline; margin:0; font-size:40px; line-height:1.45; color:var(--ground); background:color-mix(in srgb, var(--second) 82%, transparent); padding:6px 18px; border-radius:10px; -webkit-box-decoration-break:clone; box-decoration-break:clone }\n.bk { position:absolute; inset:0; overflow:hidden; color:var(--ground); background:radial-gradient(60% 75% at 92% 105%, color-mix(in srgb, var(--second), var(--ground) 18%) 0%, transparent 70%), var(--second) }\n.bk-ring { position:absolute; width:1190px; height:1190px; border-radius:50%; border:1px dashed color-mix(in srgb, var(--ground) 22%, transparent); right:-346px; bottom:-730px }\n.bk-logo { position:absolute; left:150px; top:146px; width:336px; height:auto }\n.bk-title { position:absolute; left:150px; margin:0; font-weight:400; letter-spacing:-.01em; line-height:1.05 }\n.bk-tint { color:color-mix(in srgb, var(--accent) 50%, var(--ground)) }\n.bk-line { position:absolute; left:152px; margin:0 }\n" +
  // The closing screen: centred, as the brand's end card.
  ".bk-end { background:radial-gradient(70% 80% at 60% 110%, color-mix(in srgb, var(--second), var(--ground) 14%) 0%, transparent 72%), var(--second) }\n" +
  ".bk-clogo { position:absolute; left:50%; top:272px; width:336px; height:auto; margin-left:-168px }\n" +
  ".bk-ctitle, .bk-csub, .bk-cta { position:absolute; left:0; right:0; margin:0; text-align:center }\n" +
  ".bk-ctitle { top:400px; font-size:116px; font-weight:400; letter-spacing:-.01em; line-height:1.05 }\n" +
  ".bk-rule { position:absolute; left:50%; top:544px; width:220px; height:8px; margin-left:-110px; border-radius:4px; background:var(--accent) }\n" +
  ".bk-csub { top:582px; font-size:38px; color:color-mix(in srgb, var(--ground) 72%, transparent) }\n" +
  ".bk-cta { top:708px; font-size:44px; color:var(--ground) }\n" +
  // A brand face ships its weights as separate families and the stage synthesises none: #stage sets --bold-face.
  ".bk-cta b { font-family:var(--bold-face, inherit); font-weight:400 }\n" +
  ".bk-cta span { color:var(--accent) }";

// "AI-generated video", bottom right, on every frame: call it in EVERY scene's init, the bookends included.
UI.badge = function (kit) {
  const n = kit.h('<div class="ai-badge">AI-generated video</div>');
  kit.stage.append(n);
  return n;
};

// Burned-in subtitles for a film without a recorded voice (a voiced film shows Motion's own captions instead).
// lines: [{ at, dur, text }] in the scene's seconds — the same sentences and times as film-narration.md.
UI.subs = function (kit, lines) {
  const { seg, eo, ei } = kit;
  const root = kit.h('<div class="subs"><p></p></div>');
  kit.stage.append(root);
  const p = root.querySelector('p');
  return {
    render(t) {
      let cur = null;
      lines.forEach(function (l) { if (t >= l.at && t < l.at + l.dur + 0.4) cur = l; });
      if (!cur) { root.style.opacity = 0; return; }
      if (p.textContent !== cur.text) p.textContent = cur.text;
      root.style.opacity = eo(seg(t, cur.at, cur.at + 0.15)) * (1 - ei(seg(t, cur.at + cur.dur + 0.25, cur.at + cur.dur + 0.4)));
    },
  };
};

// Opening screen, 3.5 s: logo, title, one line. o = { logo: asset file of the white-wordmark lockup, title, line }.
UI.opening = function (kit, o) {
  const { seg, eo } = kit;
  const root = kit.h('<div class="bk"><div class="bk-ring"></div>' +
    '<img class="bk-logo" src="' + kit.assets.url(o.logo) + '" alt="">' +
    '<p class="bk-title" style="top:691px;font-size:150px;white-space:nowrap">' + kit.esc(o.title) + '</p>' +
    '<p class="bk-line bk-tint" style="top:922px;font-size:52px">' + kit.esc(o.line) + '</p></div>');
  kit.stage.append(root);
  UI.badge(kit);
  const els = [].slice.call(root.querySelectorAll('.bk-logo, .bk-title, .bk-line')), ring = root.querySelector('.bk-ring').style;
  const at = [0.1, 0.4, 0.8];
  const title = root.querySelector('.bk-title'); let fs = 150;
  return {
    render(t) {
      // The title stays on one line: shrink it to the 1620 px between the margins (measured here, once the font is in).
      const nat = title.offsetWidth * 150 / fs, want = Math.min(150, Math.floor(150 * 1620 / Math.max(nat, 1)));
      if (nat > 0 && Math.abs(want - fs) > 1) { fs = want; title.style.fontSize = fs + 'px'; }
      els.forEach(function (e, i) { const k = eo(seg(t, at[i], at[i] + 0.7)); e.style.opacity = k; e.style.transform = 'translateX(' + ((1 - k) * 38) + 'px)'; });
      const d = Math.min(t / 9, 1);
      ring.transform = 'translate(' + (-38 * d) + 'px,' + (-27 * d) + 'px) rotate(' + (8 * d) + 'deg)';
    },
  };
};

// Closing screen, centred: logo, title, accent rule, one line, and with o.cta = { label, url } (config/qa-docs.json
// film.cta) the line "<label>: <url>" — 8 s with it, else 4 s. o = { logo, title, line, cta? }.
// The URL is shown as text: a video holds no clickable link.
UI.closing = function (kit, o) {
  const { seg, eo } = kit;
  const line = o.line || '';
  const cta = o.cta ? '<p class="bk-cta"><b>' + kit.esc(o.cta.label) + ':</b> <span>' +
    kit.esc(o.cta.url.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[?#].*$/, '').replace(/\/$/, '')) + '</span></p>' : '';
  const root = kit.h('<div class="bk bk-end">' +
    '<img class="bk-clogo" src="' + kit.assets.url(o.logo) + '" alt="">' +
    '<p class="bk-ctitle">' + kit.esc(o.title) + '</p>' +
    '<div class="bk-rule"></div>' +
    (line ? '<p class="bk-csub">' + kit.esc(line) + '</p>' : '') + cta + '</div>');
  kit.stage.append(root);
  UI.badge(kit);
  const els = [].slice.call(root.querySelectorAll('.bk-clogo, .bk-ctitle, .bk-rule, .bk-csub, .bk-cta'));
  const at = [0.1, 0.3, 0.6, 0.75, 1.1];
  return {
    render(t) {
      els.forEach(function (e, i) {
        const k = eo(seg(t, at[i], at[i] + 0.7));
        e.style.opacity = k;
        e.style.transform = e.classList.contains('bk-rule') ? 'scaleX(' + k + ')' : 'translateY(' + ((1 - k) * 24) + 'px)';
      });
    },
  };
};
