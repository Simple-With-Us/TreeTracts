# TreeTracts

TreeTracts (`TT`) holds the source of the live site:  the shared map in `viewer/` and the full report in `farm/`.  It also holds the farm package specification, its checker and fictional examples.  Change the report here.  The copy in Personal-Site is the old one and stays as it is until a release has been built from this repository.

## Inter-Agent Coordination

Read the current fleet handbook and the shared [coordination rules](https://github.com/Simple-With-Us/AI-Fleet-Coordinator/blob/main/TEMPLATE-AGENTS.md#inter-agent-coordination).  Claim the Linear issue before substantial work and coordinate changes in its Zulip topic in Work-In-Progress.  Use the approved seat and Git relay.  Keep the issue, work topic and pull request consistent through review and verification.

| Location | Purpose |
| --- | --- |
| `~/Code/TreeTracts` | Clean integration checkout on main |
| `~/apps/lanes/TreeTracts/<seat>-<task>` | Owned task worktree for edits and tests |

Use the configured fleet roots on each host.  Never put a task worktree inside the integration checkout.

## Package Changes

- `farm/data/` holds the real data of the family farm that the report shows, and nothing else does.  Owner names, real link names, photos, server details and anything that isn’t in that folder yet stay out.
- Keep all other example and test data fictional.  Exclude local flight exports, working reviews, contact details, service configuration and credentials.
- Keep each farm’s identity, assets and revisions separate.  Avoid breaking stable links when a display name changes.
- Preserve the distinction between an observation, an unresolved question and a missing measurement.  Tree identification and reconciliation require independent visual review of each tree.
- If the format changes, update the reference, example and tests together.

## Verify

```sh
python3 scripts/check_farm.py examples/meadow-bend
python3 -m unittest discover -s tests
node --test tests/*.test.mjs
(cd tests/farm-e2e && npm ci && npm run test:unit && npm test)
git diff --check
```
