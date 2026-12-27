# Project Status

Last verified: 2026-11-24（Asia/Shanghai）
Code baseline: `main@3cfa973` · Public release: `v1.0.4` · `/api/v1` routes: 104

## Current phase

NEXORA has completed its principal local-first product loops and is in **Release Hardening**. Memory lifecycle, profile, monthly reflection, Human 3.0/Growth, Security Center, MCP, AI Connections, provider authorization, import, managed backups, Git history/restore, GitHub Device Flow/private verification, Windows launcher and installer automation all have real implementations and automated coverage.

The 2026-11-18 hardening pass is **merged** (PR #58, `fix/desktop-ux-hardening`) and brings:

- a native desktop window host (`desktop_shell.py`) using pywebview/WebView2 when available, then Edge `--app`, then the system browser;
- `core/win_acl.py` repairing damaged DACLs for `binding.key`, `runtime.json`, `providers.json` and `provider-audit.jsonl` without rotating `binding.key`;
- a consolidated nine-entry navigation with hub tabs, a Settings page, and a persistent concept map;
- launcher startup hardening: token-free `launcher.log`, actionable port-conflict and Vault-validation errors, Windows exclusive port binding, crash recovery.

Internationalisation is complete across the workspace: `zh-CN` and `English` cover the navigation,
topbar, concepts, settings, and every page body. Both directions are covered by tests.

## Capability status

- **Implemented:** Vault create/validate/register/restart-switch, resident external-edit monitoring, memory lifecycle, profile, conversational onboarding, monthly reflection, Human 3.0, Growth, Security Center, AI Connections, provider authorization, import, managed backups, Git history/restore, GitHub Device Flow/private verification, Windows launcher and installer build/smoke automation, native desktop window host, unified Windows ACL hardening (atomic protected DACL, directory trees, damage repair), Settings page, concept map, full UI localisation.
- **Partial or deliberately limited:** Obsidian is an optional file editor rather than a required plugin; MCP currently exposes Tools but not Resources/Prompts; provider support is limited to the implemented adapters; scheduled backup is not implemented.
- **Release-hardening work:** real NTFS ACL / multi-user evidence, clean-VM installer acceptance, local Playwright environment validation, real MCP client matrix, rebuilt installer verification, and final release documentation.

## Current automated evidence (2026-11-24)

- Python script suite: all runnable `tests/test_*.py` scripts pass (30/30), including `test_local_api.py`, `test_windows_acl.py`, `test_desktop_shell.py` and `test_launcher_runtime.py`.
- Frontend: `tsc --noEmit` passes, **30/30** Vitest tests pass, `npm run build` passes, Ruff passes with one pre-existing unused-variable warning.
- **Local Playwright E2E still does not run locally.** The Playwright Chromium download does not complete in this environment (the cached browser build does not match the installed Playwright version and the CDN does not resume). CI runs E2E on GitHub-hosted runners; that is the source of truth for E2E.

## GitHub status

- Open pull requests: **1** — PR #57 (`fix/windows-private-acl`). It predates PR #58 and **currently conflicts with `main`**; PR #58 already landed `core/win_acl.py` and the desktop shell, so #57 needs a rebase or a decision to close it.
- `main` is protected and requires pull requests.

## Open release-hardening issues

| Issue | Priority | Topic |
|---|---|---|
| #60 | P0 | Consolidate Windows ACL security implementation (blocks #61, #62) |
| #61 | P0 | Verify Windows multi-user data isolation |
| #62 | P0 | Complete Windows installer upgrade acceptance |
| #63 | P1 | Redesign first-run onboarding |
| #64 | P1 | Improve Overview dashboard |
| #65 | P2 | Protect unsaved changes in Monthly Reflection |
| #66 | P2 | Establish MCP host compatibility matrix |
| #67 | P3 | Implement scheduled backup and recovery |

## Ready-to-submit branches

Both branches below are based on `main@3cfa973` (with `origin/main` merged) and verified locally.

| Branch | Commits | Contents |
|---|---|---|
| `docs/api-and-ci-hygiene` | 13 ahead | Full UI localisation (872 keys × 2 languages, 14 pages); `LOCAL_API.md` refreshed to the 104-route inventory; historical planning docs annotated; CI `timeout-minutes` on every job. |
| `fix/vault-monitor-leak` | 1 ahead | Stop the resident Vault watcher on app shutdown, plus a regression test. |

## Documentation authority

This file is the current capability-status authority. Historical Phase, planning and acceptance documents
preserve their original context; their historical “not implemented” or “complete” statements must not
override current code and current evidence. The FastAPI source currently defines 104 `/api/v1` routes,
and `LOCAL_API.md` was checked against that inventory.

## Workspace note

Two local branches are prepared and verified against `main@3cfa973`; see “Ready-to-submit branches”.
Nothing is pushed automatically.

## Workspace UX — local validation
Import is a standalone Knowledge destination (#/import). Overview prioritizes review, then first import for an empty memory space, otherwise graph exploration. Timeline and backup failures are distinct from empty results. Snapshot integrity is not evidence of recent restore testing or GitHub backup. Profile has a single empty-state action. No lifecycle or API changes.

Quick notes reuse Markdown preview and selected candidate import with source quick-note. Drafts stay in component memory. The interactive canvas is decorative; only graph edges with backend evidence are highlighted. Profile links to the graph instead of drawing example relationships.

P2 compact shell: language stays in the header, workspace options group contrast, candidate refresh and session controls. The guide remains in the sidebar and Settings. The mobile drawer restores focus to the current destination including Settings and closes on desktop resize.

Phase 3: Overview, Graph, Timeline and Profile share a transient Quick Note dialog. Profile questions reuse onboarding state and the explicit consent endpoint, without reopening first-run or changing completion markers. Only submitted candidates survive closing. Review requests use the returned candidate ID in memory and ignore superseded list responses. Browser history navigation checks unsaved drafts. Missing targeted candidates require explicit reselection. No new schema, provider or permission changes.

Phase 4 — Review uses a filtered queue, explicit human decisions, Alt+Up/Down navigation and a reading pane with expandable metadata. History is loaded on demand from the latest 100 memory events by exact memory ID. Graph topic focus is restricted to API edges with tag evidence; filters do not create relationships.
Review refresh and session controls check for unsaved edits. Timeline distinguishes unverified audit status.

Review follow-up: explicit missing candidate links survive queue refresh until manual selection or leaving Review. Successful daily captures refresh pending counts immediately, including when browser history dismisses the dialog.

### Workspace polish — Phases 5–7

- Phase 5: Profile filters only the sections returned by the authorized profile endpoint. Protected, failed, empty and populated views are separate. An empty profile offers a guided next step; pending reviews take precedence. Review focus mode hides the queue without changing filters or making decisions. Escape returns to the queue outside editing. Failed queue refresh blocks stale decisions and saves until a successful reload; explicit retry retains the requested candidate ID. Confirmed memories without visible profile entries are distinct from an empty profile.
- Phase 6: Workspace section labels, shared loading and error messages use the language resources. Errors use alert semantics. Profile retry reloads the profile rather than refreshing the candidate queue.
- Phase 7: Visible keyboard focus, wrapping controls, reduced-motion styles, off-screen canvas suspension, deferred graph filtering and off-screen queue rendering. No data contract or permission changes.
- Acceptance: run web lint, typecheck, unit tests, production build and Playwright. Profile search, failure and protection use an intercepted response in the test only. Screenshots from the test environment are not user data. These checks do not benchmark large Vault performance or certify every assistive technology.
