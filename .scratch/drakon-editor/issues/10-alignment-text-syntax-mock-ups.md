# Alignment text syntax mock-ups

Type: prototype
Status: resolved
Blocked by:

## Question

How are alignment groups (and the `compact` option) written in the Text view, so that a business analyst can read and author them? Icon text may contain `{`, `[` and `~` (code-heavy Icons), so the form must follow the same whole-word and quoting rules as the other suffixes (ticket 05 points 9, 29 and 31). The mock-ups should cover: two branches with one aligned step, an inert group with one member, a group that becomes active when a second member is added, a cycle that is reported, and `compact` on the `drakon` line. Extend the live Text view editor prototype (`prototypes/text-view-editor/`, branch `prototype/text-view-syntax`) rather than starting a new one.

## Context

- Decided in [Coordinates section semantics](04-coordinates-section-semantics.md): alignment groups `{id, label?, icons[]}`, inert groups of one, and a Diagram-level `compact` flag.
- Diagnostics follow [User-friendly diagnostics](09-user-friendly-diagnostics.md), including the cycle `error` that names both groups and the branches.

## Answer

Resolved by grilling plus a mock-up extension of the live Text view editor, 2026-11-11.

1. **`diagramstyle compact`, not a bare flag or a header suffix.** A Mermaid-`direction`-style standalone line, not inline on the `silhouette`/`primitive` line and not on the optional `drakon` wrapper (which point 8 of ticket 04 had floated, but the wrapper is optional per ticket 06, so anything living only there could never apply to an unwrapped Diagram). `diagramstyle` is a direct child of the `silhouette`/`primitive` header, in either position relative to `branch` lines. `compact` is the only recognized value; a bare or unrecognized value, a duplicate line, or a `diagramstyle` anywhere else in the tree is a Problem.
2. **`~group-id~`, not `{group-id}`.** The user's preference, from the three candidate delimiters ticket 05's quoting rule (points 9, 29, 31) already anticipated. `group-id` is a single lowercase token (`\S+`), the same shape as an `@name` label, not free text.
3. **No text form for the Model's optional `label`.** Accepted as a gap for now: the `group-id` itself is the readable name in the outline; a distinct `label` is reachable only through the raw JSON "Source" tab.
4. **Inert vs. active is never stated explicitly.** It falls out of how many branches use a `group-id`, matching ticket 04 point 3: one branch is inert, two or more is active. A group can have at most one Icon per branch; a second Icon in the same branch is a Problem.
5. **`[duration]` and `~group-id~` may trail in either order**, each stripped at most once from the end of a line.
6. **The cycle diagnostic needs no new syntax.** Active groups that disagree on order across branches (one branch has G1 before G2, another has G2 before G1) report one Problem naming both groups and both branches.

Mock-ups added to `prototypes/text-view-editor/` (branch `prototype/text-view-syntax`): a new "Diagram style and alignment groups" walkthrough covers all five required cases (two branches with one aligned step, an inert single-member group, a group becoming active at a second member, a reported cycle, and `diagramstyle compact`), plus `diagramstyle`/`~group~` snippet buttons and `layout.compact`/`layout.alignments` summarized in the facts panel. `internal/drakon-text.js` implements the parsing, validity and cycle checks; drakonwidget does not draw `compact` or alignment groups, since the automatic layout algorithm that would honour them is a separate, undesigned fog item (ticket 04 point 9).
