# DSH-Work

A local workflow editor and system-prompt plugin for DeepSeek Harness. Departments, employees and nested SOPs share a canvas model. Each published revision includes JSON and a readable Markdown SOP.

## Install

Requires Node.js 22 or later, Python 3 and a DSH profile running ds-bot. In the Electron desktop application, open **Settings → Plugins → Add plugin**, enter the release tarball URL below, then enable the bundle. Some Desktop versions reserve this profile for the application manager. For a CLI-managed web profile:

```sh
dsh plugin --profile web add https://github.com/jshaofa1-svg/DSH-Work/releases/download/v0.5.0/dsh-work-0.5.0.tgz
```

Enable the bundle in the profile and reload it when active work permits. The included Cordis patch mounts the host plugin. Open [the local workflow editor](http://127.0.0.1:18767/). The editor also runs independently with `npm start` from a checkout. The DSH host plugin supplies the system-prompt hook.

## Working with a team

The editor reads roster metadata from the local ds-bot state. It creates a department canvas and a role template for each employee, and tracks moves by stable bot ID. Start with the bundled editorial example or edit the live graph. Select a node to edit its inputs, outputs and acceptance criteria. Drag a connector or select dependencies in the inspector. Open a node to edit its subcanvas.

Publishing validates the hierarchy and dependency graph. On each matching prompt assembly the host reads the current version and includes the applicable constraints and SOP. The plugin supplies instructions and evidence requirements. Human review and the host's existing permissions remain responsible for enforcement.

Each parent-level handoff appears as a stable IN or OUT interface on the child canvas. Internal steps can connect to those interfaces; the operator can return to the parent handoff from either interface. Parent edits update the child interfaces, while the published SOP describes the cross-level path. Clearing a layer keeps its interface nodes. The editor can connect unlinked first and last steps before publishing.

The local editor supports Shift multiselection, batch alignment, cross-level search (Cmd/Ctrl+K), a collapsible minimap, and optional aggregate employee status badges. Roster transfers reconcile orphaned handoffs and duplicate employee cards before publishing the next local revision.

See [the operator guide](GUIDE.md) for versioning, configuration and rollback. Run `npm test` for the integration tests. Licensed under MIT.

## Changelog

### 0.5.0

- Batch editing: Shift multiselection and box selection, a batch toolbar for move, delete, left/top alignment and horizontal/vertical distribution, with undo feedback for every operation.
- Cross-level search (Cmd/Ctrl+K) across canvases by node, Bot, handoff or gate, with breadcrumb results and click-to-locate centering.
- Collapsible minimap showing the current viewport, with click and drag navigation.
- Optional aggregate employee status badges (activity dot, open work count, pending review) that hide themselves when the roster source is unavailable.
- Roster transfers now reconcile orphaned handoffs and duplicate employee cards before publishing; automatic layout keeps a safe gap around every card, including fixed parent interfaces.

### 0.4.0

- Scoped workflow publishing and cross-level IN/OUT interfaces.

### 0.3.0

- Recovered published workflows and roster-driven canvas editing.

### 0.2.0

- Typed workflow nodes and conditional handoff branches.

### 0.1.0

- Versioned hierarchical workflow editor with the DSH prompt integration.
