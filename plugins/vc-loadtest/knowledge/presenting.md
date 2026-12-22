# Presenting results to the operator — every vc-loadtest command

- **Results are plain text.** A decision, a list of checks, a table of changes or a summary is written as Markdown
  text — list items with ✓ / ✗, or a table. A fenced code block is only for a command the operator runs: the app gives
  a code block a Copy (and Run) button, so a result in one reads as a command.
- **One fact per line, in the line it belongs to.** A version number stands in the versions line, never under a ✓
  about something else; a ✓ and a ✗ never say opposite things about the same thing.
- **An HTML page is shown, never only named.** `script-update.html` and `report.html` are opened in the operator's
  browser (`xdg-open` / `open` / `start` with the absolute path), sent as a file when the client can, and summed up in
  two or three lines: what it says, not where it is. The pages draw their charts and maps in the browser; an app's file
  preview shows them without.
- **The next step is named** at the end of every command: what the operator types next, or what a person must do first.
