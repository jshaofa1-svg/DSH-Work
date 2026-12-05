# Operator guide

- The breadcrumb returns to any ancestor. “编辑本层约束” edits the node that owns the current canvas. Dependencies connect peers. An edge from A to B means A must be accepted before handing over to B. Root-level edges connect departments. Child canvases can be nested without a predefined number of levels.
- Changes remain a local draft until published. Export JSON before importing or manually merging concurrent work. A stale base revision receives HTTP 409. “导出 SOP” downloads the published Markdown. Re-import an earlier version's JSON and publish to roll back the content.
- The state directory defaults to `$DSH_HOME/dsh-work`; DSH home defaults to `~/.dsh`. The optional settings `DSH_WORK_HOME`, `DSH_WORK_STATE` and `DSH_WORK_PORT` select a private revision directory, a local ds-bot state path and a loopback port. Cordis config also accepts `dir`, `source`, `port`, and `editor: false` for a hook-only host.
- `current.json` names the current revision. Each `versions/<revision>/` contains `流程方案.json` and `岗位SOP.md` (older English filenames remain readable). The pointer advances after both files are written. If a process dies holding `publish.lock`, verify all publishers have stopped before clearing that stale lock. Keep the entire revision directory when backing up.
- Host file events, periodic refresh, and prompt assembly all check the roster. New staff receive a role canvas and a default execution step. Moving an employee preserves their nested work and removes invalid cross-canvas edges. Historical versions remain immutable. Agents without a department appear under “未分组”.
- The roster reader selects IDs, section and bot names, session ownership, and aggregate activity indicators. It skips message text, credentials and custom instructions. The editor binds to loopback and rejects cross-origin writes. Use an isolated private instance for each OS user. Workflow files are local business data and should not be committed with plugin source.
- Disable or remove the bundle and reload the DSH profile to detach the prompt hook. Stop any standalone editor separately. Publishing a workflow with edited native staff profiles can update the managed `<!-- dsh-work:begin -->` block through the local ds-bot bridge; it preserves handwritten instructions and creates a timestamped backup before the host's native save.

## Events, decisions and handoffs

Choose an actor, event or decision before adding a node, or change its type in the inspector. Draw a connection from an output port to an input port. You can also select a target in the inspector and add the connection with the keyboard. Click a line or its label to edit the event name, condition and deliverable, or to delete that connection. Separate connections may share the same endpoints. A decision can return work for revision and can route exceptions to a human reviewer.

Prerequisites are blocking dependencies and must remain acyclic. Event transitions can loop. Existing documents load with their original prerequisites intact. Actor assignments, decisions, branch conditions and deliverables are included in exported Markdown and the applicable agent SOP. Keep private workflows in the local version store.

## Cross-level interfaces

Every parent-level incoming handoff creates a cyan dashed IN interface on the child canvas. Every outgoing handoff creates an amber dashed OUT interface. Connect IN to the first internal step and the final step to OUT with any of the eight anchors. The Flow menu can fill missing first and last connections as an undoable draft. Interface IDs follow their parent edge IDs: renaming an event updates its child label, and removing the parent edge removes the interface and its attached child links. Clear-layer actions retain interfaces that still belong to parent edges.

The interface's “返回上级 ↗” button opens the parent canvas and highlights its source handoff. The inspector previews cross-level links, and Markdown SOPs include the upstream source, internal step, and return target. Interfaces are derived from published workflow edges, not from roster credentials or private plugin files.

## Editing and recovery

Use the left component buttons or drag a staff member from the searchable roster onto the canvas. Drag an output port to an input port to preview and create a transition. The inspector edits the selected node or transition. Publish persists the draft with a version check. The history selector opens an immutable revision for inspection and export.

Membership transfers keep existing handoffs in their original canvas using a bound actor reference. Published revisions are validated before activation. A broken head recovers the latest readable complete revision. A temporarily unreadable roster displays the last publication and a diagnostic with a retry action.


## Navigating the canvas

Wheel or pinch over the canvas to zoom around the pointer (25–200%). Drag empty space to pan. Fit frames the current level. The percentage button centers it at 100%. The left library and right inspector float above the canvas. Click an empty spot to clear selection. The fullscreen button requests the browser's native fullscreen mode. An embedding page must grant the iframe fullscreen permission.

Hold Shift to click multiple nodes or drag a selection box over blank canvas space. The batch bar moves, deletes, aligns, or distributes selected nodes. All batch edits are draft changes and support Cmd/Ctrl+Z. Automatic layout keeps at least 24 pixels of space around cards, including fixed parent interfaces. Cmd/Ctrl+K searches every canvas by node, Bot, handoff, or gate; choose a result to open its level and center the card. The collapsible minimap shows the current viewport and supports click or drag navigation.

The optional Status button shows an aggregate activity dot, open work count, and pending human review on employee cards. Statuses come only from selected read-only roster metadata; the interface hides them when that source is unavailable. No message, instruction, credential, or private work text is included in status metadata.

Select a node to reveal Delete on the card and in the inspector. Delete or Backspace also works outside text fields. Deletion removes the draft subtree, its connections and its dependencies. Publish to apply it. Explicitly removed roster nodes stay excluded when the roster refreshes. The employee is still available in the library. Reload to discard unpublished changes, or import a previously exported workflow to restore a published subtree.
