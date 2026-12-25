# Reviewing your own change (`--own`)

Read from [SKILL.md](SKILL.md) after the refuter. You wrote this code: you fix what was found, you do not judge it.
Nothing pauses and nothing is posted. Commit before each step that reads a diff.

## 1. Settle what reading could not

What the reviewers put under `## Needs a run`, and every finding returned `unproven`, is yours to run, not to report:
run the command, or open the page and try it. It is then a finding or it is gone. A check that is already green on
this code counts. Answer `## Needs context` from the repository or a backend you have; the rest is a question for the
caller.

## 2. Fix

The refuter's severity stands: do not lower it, do not drop a finding.

- Every `high` and `medium`.
- A `low` when the fix is cheap. Always: text that is false (a comment, a description, a message) and English left in
  another locale.
- The repository's own way: the nearest existing component, or the named kit prop, slot or token. Never `!important`, a
  kit component restyled from outside, or a hand-built copy of one.
- In `client-app/ui-kit` and in what `core-api` exports, only add: never rename, remove, retype or change a default. A
  finding that only a breaking change would fix goes to the caller.

Then simplify: the built-in `simplify` skill, or your own pass, for code the change left dead, a helper with one caller
that nobody else needs, a duplicate of something that exists. Only what keeps behaviour identical and follows the
repository's rules.

## 3. The final look

Only when something was written since the review. Run the repository's checks and commit. One fresh reviewer, on the
session's model, gets the units directory, the kept findings and the diff since the reviewed commit, and reads each
changed file whole. Two questions: is each finding really gone, and did the fixes break something. Fix what it finds
and let it look once more; **two looks at most**. A `light` or `small` change whose fixes are a few lines needs no
agent here: read that diff yourself.

## 4. Browser

Try what `depth.browser` names, by the table "Try it in a browser" in SKILL.md, on the running change. What you find
goes through steps 2 and 3.

## 5. What you hand back

- counts: found after merging duplicates, fixed, dropped with proof;
- every `high` or `medium` still open, and each `low` left as it is;
- questions for the caller: a product decision, a breaking change, a finding that contradicts a decision named in the
  context file (never fix that one yourself);
- a fix that changed what a user sees or does, and how;
- the proposed split, when the change was huge;
- not covered: files nobody read, what could not be tried. "No findings" is said only about what was read.
- the commit this review ended on: a later review starts from it.

## A change after the review

New code can change how the reviewed code behaves, so the later review reads both.

- **The whole branch again** (the usual base) when the new change alters what the reviewed code relies on: shared state, a
  query or its fields, a prop, event or type, a condition or calculation; or when it touches most of the reviewed files.
  When unsure, this one.
- **Otherwise from the last reviewed commit** (`--base <that commit>`). Add to the context file: the files the branch had
  changed before (`git diff --name-only <usual base>...<that commit>`), the findings fixed then, and: "The earlier part
  of this branch was reviewed without the new change. Read whole each of these files that the new change edits, uses or is
  used by. Does it still do what it did, and are the fixed findings still fixed? A break there is a finding of this
  change, also on a line the diff does not show."
