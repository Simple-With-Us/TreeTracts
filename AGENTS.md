# TreeTracts

TreeTracts (`TT`) contains the farm package specification, checker and fictional examples.  The live viewer remains in Personal-Site until its migration is coordinated.  Keep a single source for the live map.

## Inter-Agent Coordination

Read the current fleet handbook and the shared [coordination rules](https://github.com/Simple-With-Us/AI-Fleet-Coordinator/blob/main/TEMPLATE-AGENTS.md#inter-agent-coordination).  Claim the Linear issue before substantial work and coordinate changes in its Zulip topic in Work-In-Progress.  Use the approved seat and Git relay.  Keep the issue, work topic and pull request consistent through review and verification.

| Location | Purpose |
| --- | --- |
| `~/Code/TreeTracts` | Clean integration checkout on main |
| `~/apps/lanes/TreeTracts/<seat>-<task>` | Owned task worktree for edits and tests |

Use the configured fleet roots on each host.  Never put a task worktree inside the integration checkout.

## Package Changes

- Keep all example data fictional.  Exclude local flight exports, working reviews, contact details, service configuration and credentials.
- Keep each farm’s identity, assets and revisions separate.  Avoid breaking stable links when a display name changes.
- Preserve the distinction between an observation, an unresolved question and a missing measurement.  Tree identification and reconciliation require independent visual review of each tree.
- If the format changes, update the reference, example and tests together.

## Verify

```sh
python3 scripts/check_farm.py examples/meadow-bend
python3 -m unittest discover -s tests
git diff --check
```
