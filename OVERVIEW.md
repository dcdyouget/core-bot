# Core Bot

Core Bot adds a cross-host orchestrator bot to Paseo. It opens from the left sidebar header and pairs a native Paseo agent chat on the left with a live monitoring panel on the right.

## How it works

Core Bot runs a dedicated orchestrator agent session on the current host using the host's configured coding agent CLI and delegates repository tasks to worker sessions across connected hosts. Each delegated task tracks its target host, project, workspace mode, step progress, and status.

When a worker requests a permission or raises a decision, Core Bot posts a non-blocking interactive decision card into the bot timeline and lists it in the right monitoring panel. Selecting an option forwards the decision directly back to the originating worker session and updates the card in place without interrupting ongoing chat.

State is stored as append-only per-host JSONL event logs (`events/<serverId>.jsonl`) with host-scoped event IDs so offline hosts can merge logs deterministically when synchronized through a shared directory.

## Setup

Enable plugins on the target Paseo daemon and ensure at least one coding agent provider is available. Configure optional defaults under Settings > Plugins > Core Bot, including the default workspace mode (direct project directory or Git worktree), default worker preset, default provider, and event log directory.

## Capabilities and limits

- Reads connected hosts, projects, workspaces, agents, providers, and daemon profiles through the Paseo SDK.
- Creates workspaces and worker agents on local or connected remote hosts when instructed.
- Writes append-only event logs and local projection caches under the configured data directory on the daemon host.
- Does not transmit data to external third-party services beyond the coding agent providers already configured in Paseo.
