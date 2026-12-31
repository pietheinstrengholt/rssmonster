# Client regression checklist

| Area | Acceptance check |
| --- | --- |
| Late network errors | A failed request from the previous session leaves the new shell online. |
| Recent searches | History stays within one API origin and user. Discard legacy history without an owner. |
| Cross-tab logout | A current logout reaches its peer. Delayed logout leaves a replacement login and cookie intact. |
| Push ownership | Checking an endpoint under another account reports false. Only explicit subscription can transfer it. |
| Missing Smart Folders | A cold offline start followed by reconnect restores Smart Folder definitions and counts. |
| Stalled pagination | A visible replacement collection requests its next page once when an obsolete page releases the lock. Leaving the sentinel cancels that retry. |
| Duplicate recovery loads | Reconnect issues one foreground Article refresh per mounted feed after restoring settings and folders. |
| Remote Smart Folder edits | A changed revision reloads definitions before applying counts, including same-ID changes and additions to an empty list. |
| Article retrieval and preferences | A late Article response preserves newer preferences. |
| Interrupted Assistant | Interrupting a request leaves the Assistant usable. |
| Keyboard and modal focus | Article commands stay inactive behind dialogs. Tab stays inside and Escape returns focus to the opener. |
| Asynchronous settings | Block saves after failed loads, wait for pending writes, reconcile partial success and ignore obsolete completions. |
| Shell consolidation | Both toolbars apply the same selection rules and close on Feed changes while keeping layout-specific controls. |
| Reader and stream | Reader and stream share progress and command handling. Navigation targets only selectable rows. |
| Distributed API contracts | Webhook and Feed refresh transport live in the API layer. Feed refresh and Assistant consume one event reader. |
