# Operator guide

- The breadcrumb returns to any ancestor. “编辑本层约束” edits the node that owns the current canvas. Dependencies connect peers. An edge from A to B means A must be accepted before handing over to B. Root-level edges connect departments. Child canvases can be nested without a predefined number of levels.
- Changes remain a local draft until published. Export JSON before importing or manually merging concurrent work. A stale base revision receives HTTP 409. “导出 SOP” downloads the published Markdown. Re-import an earlier version's JSON and publish to roll back the content.
- The state directory defaults to `$DSH_HOME/dsh-work`; DSH home defaults to `~/.dsh`. The optional settings `DSH_WORK_HOME`, `DSH_WORK_STATE` and `DSH_WORK_PORT` select a private revision directory, a local ds-bot state path and a loopback port. Cordis config also accepts `dir`, `source`, `port`, and `editor: false` for a hook-only host.
- `current.json` names the current revision. Each `versions/<revision>/` contains `workflow.json` and `SOP.md`. The pointer advances after both files are written. If a process dies holding `publish.lock`, verify all publishers have stopped before clearing that stale lock. Keep the entire revision directory when backing up.
- Host file events, periodic refresh, and prompt assembly all check the roster. New staff receive a role canvas and a default execution step. Moving an employee preserves their nested work and removes invalid cross-canvas edges. Historical versions remain immutable. Agents without a department appear under “未分组”.
- The roster reader selects only IDs, section names, bot names and session ownership. It skips message text, credentials and custom instructions. The editor binds to loopback and rejects cross-origin writes. Use an isolated private instance for each OS user. Workflow files are local business data and should not be committed with plugin source.
- Disable or remove the bundle and reload the DSH profile to detach the prompt hook. Stop any standalone editor separately. The plugin does not modify Bot instructions or the DSH state file.

## Events, decisions and handoffs

Choose an actor, event or decision before adding a node, or change its type in the inspector. Draw a connection from an output port to an input port. You can also select a target in the inspector and add the connection with the keyboard. Click a line or its label to edit the event name, condition and deliverable, or to delete that connection. Separate connections may share the same endpoints. A decision can return work for revision and can route exceptions to a human reviewer.

Prerequisites are blocking dependencies and must remain acyclic. Event transitions can loop. Existing documents load with their original prerequisites intact. Actor assignments, decisions, branch conditions and deliverables are included in exported Markdown and the applicable agent SOP. Keep private workflows in the local version store.

## Editing and recovery

Use the left component buttons or drag a staff member from the searchable roster onto the canvas. Drag an output port to an input port to preview and create a transition. The inspector edits the selected node or transition. Publish persists the draft with a version check. The history selector opens an immutable revision for inspection and export.

Membership transfers keep existing handoffs in their original canvas using a bound actor reference. Published revisions are validated before activation. A broken head recovers the latest readable complete revision. A temporarily unreadable roster displays the last publication and a diagnostic with a retry action.
