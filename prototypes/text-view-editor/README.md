# Prototype: live Text view editor

Throwaway. This started as the **Text view syntax mock-ups** ticket (`.scratch/drakon-editor/issues/06-text-view-syntax-mock-ups.md`) and now also carries the **Alignment text syntax mock-ups** ticket (`.scratch/drakon-editor/issues/10-alignment-text-syntax-mock-ups.md`) on the Drakon Editor wayfinder map.

It answers two questions: can a process owner write a Diagram as an indented outline and get exactly the drawing they meant (ticket 06), and how are alignment groups and the `compact` layout option written in that same outline (ticket 10)?

## Run it

Open `index.html` in a browser by double-clicking it. There is no server and no build. It loads `../../libs/drakonwidget.js`.

To open a walkthrough step directly, add `#s=<tab>&k=<step>` to the URL. For example, `index.html#s=4&k=4` opens the loop-back mistake.

## How it works

1. **Text → Model.** `DrakonText.parse` turns the text into a Model in the ticket 03 shape and collects diagnostics. It lives in `internal/drakon-text.js`, which is pure: no DOM access.
2. **Model → drakonwidget.** `DrakonText.toDrakonwidget` converts the Model into drakonwidget items.
3. **Draw.** `libs/drakonwidget.js` draws the result, read-only.

The page is a thin shell over the module:
- the editor
- buttons that insert snippets
- a panel showing what the text says
- the Problems list
- the Model and drakonwidget JSON
- the guided walkthroughs

### Internal module

`internal/drakon-text.js` contains the existing parser, diagnostics, graph helpers and Model → drakonwidget conversion. It has no DOM or renderer dependencies and is not a published package.

The page loads it as a classic script, exposing `DrakonText` without requiring a server or build. Node consumers use `require("./internal/drakon-text.js")`, which returns the same two operations: `parse(text)` and `toDrakonwidget(model)`. Both return data; neither draws or updates the editor. Syntax and Model behavior are unchanged by the extraction.

## Syntax tested

The syntax is ticket 05 plus the amendments recorded in ticket 06.

- Start directly with `primitive <name>` or `silhouette <name>`. The original `drakon` wrapper, with the header indented beneath it, remains valid.
- A question outcome containing only a jump may be written `yes goto <branch>`, `no goto <branch>`, `yes goto @label`, or `no goto @label`. This has exactly the same meaning as an indented `goto`, including exit ordering and guard shorthand. Inline jumps cannot also have indented steps; use a block for several steps. Other inline statements are not supported.
- `goto <branch>` switches branch.
- A path that reaches the bottom of a branch continues to the next branch in text order. This also applies to empty branches and question or case outcomes without an explicit jump. The final branch reaches End.
- Branch reachability starts at the first branch and follows all possible paths, including explicit and default transitions. An unreachable branch gets one non-blocking amber warning on its `branch` line; clicking it selects that line. The branch remains in the Model and on the Canvas.
- `goto @name` jumps to the line marked `@name`. When the target is lower in the drawing it is a join; when it is higher it is an arrow loop.
- `loop` is the only block loop.
- Guard shorthand: a question that lists a single `yes` or `no` block ending in `goto` puts that block on the side, and the following lines continue downwards.
- `input`, `output`, `shelf <who>: <what>`, `insert <text> -> <id>`, `note:`, the `[duration]` suffix and `"literal"` lines are supported.
- The old keywords `join`, `repeat` and `again` are flagged as Problems.
- `diagramstyle compact` (ticket 10) is a direct child of the `silhouette`/`primitive` header, independent of branch order. `compact` is the only recognized value; it sets `layout.compact` on the Model. `diagramstyle` anywhere else is a Problem.
- A trailing `~group-id~` suffix (ticket 10) tags an Icon into alignment group `group-id`, a single lowercase token with the same shape as `@name` labels. It may trail in either order with `[duration]`. A group used on one branch is **inert**; used on two or more branches it is **active** and is recorded in `layout.alignments`. A group can have at most one Icon per branch (a Problem otherwise), and active groups that disagree on order across branches report a cycle naming both groups and both branches. There is no text form for the Model's optional `label` yet; the `group-id` itself is the readable name.

For example, the concise form below is equivalent to walkthrough “Silhouette and goto”, step 4. Branch B still gets one unreachable-branch warning:

```text
silhouette "Example default next branch" (claim)
  branch A
    question to C?
      yes goto C
      no goto D
  branch B
  branch C
  branch D
    action
```

## Findings so far

- **The guard shorthand matches the full form.** The flat `hitBox` produces the same Model as the version nested four levels deep. A loop-back written only in the `no` block also produces the same Model as writing both `yes` and `no` blocks.
- **Up or down must be read from the drawing.** `getEarRole` has its label on an earlier line, yet it draws as a join.
- **drakonwidget expects the arrow loop at the top.** Its `arrow-loop` item sits at the top of the loop: both the line coming in from above and the loop-back point at it.
- **No End is fine.** drakonwidget draws a Diagram with no End Icon (the `debounce` state machine) without trouble.
- **drakonwidget fails on Models with gaps.** When the text has Problems, drakonwidget throws internal errors. The Canvas view therefore shows the first Problem, with its suggested fix, instead.
- **Warnings are not drawing errors.** Unreachable branches stay visible. If drawing fails, the Canvas error panel uses an error diagnostic, never an unreachable-branch warning.
- **drakonwidget does not draw `compact` or alignment groups.** Both ride along in the Model's `layout` section (check the Model tab); the Canvas view still draws the regular column layout, since the automatic layout algorithm that would honour them is a separate, undesigned fog item (ticket 04 point 9).

## Regression tests

Run `node --test prototypes/text-view-editor/text-view.test.cjs` from the repository root. Uses Node's built-in test runner, with no dependencies.

The suite imports the internal module directly and exercises `DrakonText.parse` and `DrakonText.toDrakonwidget`: optional wrappers, inline question jumps and their diagnostics, compatibility with indented outcomes, default transitions, explicit jumps, empty branches, disconnected and reachable cycles, partial question/case outcomes, loop exits, and the guided walkthroughs. It also checks that the browser script loads without a DOM and matches the Node module.

Run `node --test prototypes/text-view-editor/*.test.cjs` to include the headless browser regression. It requires `google-chrome` on PATH, or `CHROME_BIN` pointing to a Chrome/Chromium executable. It checks amber styling, click-to-line navigation, warning removal after editing, and continued Canvas rendering with all branches visible. Its temporary browser profile is removed afterwards.
