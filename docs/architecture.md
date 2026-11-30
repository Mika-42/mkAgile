# Runtime architecture

The Commander entry point resolves the selected directory. Initialization creates missing workspace files. Express acquires ownership before accepting writes and serves the compiled Vue application on loopback. The CLI verifies workspace identity at the discovered port. It can rebuild read-only views directly when the server is offline.

HTTP routes delegate mutations to the application service. One promise queue serializes all participating requests, including multi-task checks. Inside the queue each operation reloads the Markdown and configuration, computes the dependency graph, validates changes and persists them. A rejected operation releases the queue. The file layer uses no-clobber hard links for creation and a temporary file followed by rename for updates. It checks ownership and the expected revision before replacing a task.

Ownership records include an owner UUID, host, PID, canonical workspace and bound port. The owner releases the record on graceful shutdown. A stale record requires operator verification. Deleting a live owner's record invalidates the coordination guarantee.

Single-file replacement protects against partial file contents. Position normalization and moving a column's tasks involve multiple replacements. A failed migration leaves the source column until its tasks are handled. Refresh the workspace and retry using the current revisions. Independent filesystem writers can race a server even during the final compare-and-replace interval. Coordinate shared writes through one server and avoid network filesystems.

Chokidar coalesces notifications. Server-sent events invalidate the Pinia snapshot. Clients reload on connection and reconnection. Malformed files produce diagnostics. Dependency cycles and missing references affect availability. Unknown status values remain visible through diagnostics and Tasks. The server computes progress and workload from the files. Browser storage holds the theme preference.

The server accepts loopback hosts and matching browser origins. It restricts API bodies, validates identifiers and checks workspace paths for symlinks. Markdown rendering disables raw HTML. The application assumes trusted local filesystem access. Claims and review operations coordinate participants without creating user security boundaries.
