// How deep to review, from what the changed lines do and how many there are. A file's tier says how far
// a mistake in it can reach; this says how much there is to get wrong: a moved button in checkout and a new
// total in checkout are the same tier and not the same review.

const SKIPPED = /\.(test|spec|test-d|stories)\.[jt]sx?$|\/__tests__\/|\/__mocks__\/|\.mdx?$|(^|\/)locales\/|\/api\/graphql\/types\.ts$|\/graphql\/types\.ts$|contract\/index\.d\.ts$|yarn\.lock$|\.(png|jpe?g|svg|webp|woff2?|ico|snap|page)$|(^|\/)(llms|specs|docs)\//;
const STYLE_FILE = /\.(s?css)$|tailwind\.config|\/presets\/|\/designs\//;

const TOOLING = /\.([cm]?[jt]s|sh|ya?ml|py)$/;

// Nothing in these for anyone to read: a release number, an image, generated code.
const UNREAD_ZONES = ["build-version", "assets", "generated"];

const LINE_LIMIT = { small: 150, normal: 600 };
const FILE_LIMIT = { small: 5, normal: 30 };
// Up to this many lines one reviewer is enough even in a costly area; looks alone can take more.
const TINY = { logic: 10, looks: 50 };

// What appears in one list and not in the other, counting repeats: a moved piece is no difference.
function difference(before, after) {
  const count = new Map();
  for (const piece of before) count.set(piece, (count.get(piece) ?? 0) - 1);
  for (const piece of after) count.set(piece, (count.get(piece) ?? 0) + 1);
  return [...count].filter(([, n]) => n !== 0).map(([piece]) => piece);
}

const section = (text, tag) =>
  [...text.matchAll(new RegExp(`^<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)^</${tag}>`, "gm"))].map((match) => match[1]).join("\n");
const CLASSES = /\s:?class="[^"]*"/g;
const tags = (text) =>
  text.replace(/<!--[\s\S]*?-->/g, "").replace(CLASSES, "").replace(/\s:?data-test-id="[^"]*"/g, "").split(/(?=<)|(?<=>)/).map((piece) => piece.replace(/\s+/g, " ").trim())
    .filter((piece) => piece && !/^<\/|^<(div|span|template|section|p|ul|li)\s?>$/.test(piece));
const classes = (text) => (text.match(CLASSES) ?? []).map((piece) => piece.replace(/\s+/g, " ").trim());
const statements = (text) =>
  text.split("\n").map((line) => line.trim()).filter((line) => line && !/^(\/\/|\/?\*|import .* from |[{}()[\];,]+$)/.test(line));
const PINNED = /^(- )?(uses|ref|image|version):|^#/;
const rules = (text) => text.split("\n").map((line) => line.trim()).filter(Boolean);

function changes(path, before, after) {
  if (STYLE_FILE.test(path)) return { script: [], template: [], style: difference(rules(before), rules(after)) };
  if (!path.endsWith(".vue")) return { script: difference(statements(before), statements(after)), template: [], style: [] };
  const [was, now] = [section(before, "template"), section(after, "template")];
  return {
    script: difference(statements(section(before, "script")), statements(section(after, "script"))),
    template: difference(tags(was), tags(now)),
    style: [...difference(rules(section(before, "style")), rules(section(after, "style"))), ...difference(classes(was), classes(now))],
  };
}

const MONEY = /price|subtotal|\btotals?\b|amount|currenc|discount|\btax|coupon|payment|quantit|placeOrder|createOrder/i;
const MONEY_PATH = /(^|\/)(cart|checkout|payment|quotes?|reorder|bulk-order)[/.-]/i;
const ACCESS = /v-html|innerHTML|[pP]ermission|isAuthenticated|isCorporate|checkPermissions|sanitiz|window\.open|location\.(href|assign|replace)|returnUrl|[aA]ccessToken/;
const ACCESS_PATH = /(^|\/)(auth|identity|permissions?|security|guards?)[/.-]|sign-in|sign-up|password/i;
const PUBLIC_PATH = /client-app\/(core-api\/|core\/|router\/|i18n\.ts|app-runner|main\.ts|shared\/[^/]+\/index\.ts|shared\/common\/)|federation/;
const SETTINGS_PATH = /client-app\/config\//;
const REQUEST = /use\w*(Query|Mutation)\b|\bfetch\w*\(|\bmutate\b|\bload\(|refetch|\bloading\b/;
const CONTROL = /<(button|input|select|textarea|a|Vc(Button|Input|Checkbox|Radio|Select|Modal|Popover|Dialog|Tabs?|Switch|Link|Menu|Dropdown|Textarea|Quantity)\w*)[\s>]|@click|@key|tabindex|\bfocus\(|openModal|closeModal/;

// files: classified files; read: { base(path), head(path) }. Mechanical files are not counted: nobody reads
// them line by line. Returns the level, why, and what is worth trying in a browser.
export function reviewDepth(files, read) {
  const live = files.filter((f) => !f.mechanical && !SKIPPED.test(f.path));
  const app = live.filter((f) => f.path.startsWith("client-app/"));
  const textOf = (f) => [f.status === "A" ? "" : read.base(f.path) ?? "", f.status === "D" ? "" : read.head(f.path) ?? ""];
  const other = live
    .filter((f) => !f.path.startsWith("client-app/") && TOOLING.test(f.path) && !/dependabot\.yml$/.test(f.path))
    .filter((f) => !difference(...textOf(f).map(rules)).every((line) => PINNED.test(line)))
    .map((f) => f.path);
  const lines = app.reduce((sum, f) => sum + Math.max(f.added, f.deleted), 0);
  const raised = {};
  const raise = (reason, path) => (raised[reason] ??= []).push(path);
  const has = { behaviour: other.length > 0, style: false };
  const browser = { look: false, keyboard: false, requests: false, print: false };
  let logicChanged = false;

  for (const f of app) {
    const [before, after] = textOf(f);
    const change = changes(f.path, before, after);
    const logic = [...change.script, ...change.template];
    const says = (pattern) => logic.some((piece) => pattern.test(piece));
    if (logic.length) logicChanged = true;
    // Reordered statements are no new logic, but someone still has to read them.
    if (logic.length || scriptOf(f.path, before) !== scriptOf(f.path, after)) has.behaviour = true;
    if (change.style.length) has.style = true;
    if (f.path.includes("/print/") || change.style.some((rule) => /print/.test(rule))) browser.print = true;
    if (logic.length && (REQUEST.test(after) || f.path.endsWith(".graphql"))) browser.requests = true;
    if (says(CONTROL)) browser.keyboard = true;
    if (f.path.startsWith("client-app/ui-kit/") && (logic.length || change.style.length)) raise("ui-kit", f.path);
    if (/\/(presets|designs)\/|tailwind\.config|assets\/styles\//.test(f.path)) raise("design", f.path);
    if (!logic.length) continue;
    if (MONEY_PATH.test(f.path) || says(MONEY)) raise("money", f.path);
    if (ACCESS_PATH.test(f.path) || says(ACCESS)) raise("access", f.path);
    if (PUBLIC_PATH.test(f.path)) raise("shared", f.path);
    if (SETTINGS_PATH.test(f.path)) raise("settings", f.path);
  }
  browser.look = logicChanged || has.style;

  const size = lines > LINE_LIMIT.normal || app.length > FILE_LIMIT.normal ? "large"
    : lines > LINE_LIMIT.small || app.length > FILE_LIMIT.small ? "normal" : "small";
  const reasons = Object.keys(raised);
  const costly = Boolean(raised.access || raised.settings) || (reasons.length > 0 && lines > (logicChanged ? TINY.logic : TINY.looks));
  const toRead = files.some((f) => (f.mechanical ? f.mechanical !== "generated" : !UNREAD_ZONES.includes(f.zone)));
  const level = app.length === 0 ? (other.length ? "small" : toRead ? "light" : "none") : size === "small" && costly ? "normal" : size;
  const why = level === "none" ? "nothing to read: a release number, images or generated files"
    : level === "light" ? "no logic changed: translations, dependencies, versions, docs or tests"
    : `${app.length || other.length} file(s), ${lines} line(s)${size === "small" && level === "normal" ? `; raised by ${reasons.join(", ")}` : reasons.length ? `; touches ${reasons.join(", ")}` : ""}`;
  return { level, why, lines, files: app.length, raised, other, has, browser: Object.keys(browser).filter((key) => browser[key]) };
}

const scriptOf = (path, text) => (STYLE_FILE.test(path) ? "" : statements(path.endsWith(".vue") ? section(text, "script") : text).join("\n"));
