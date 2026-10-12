# Version history

Each completed change set bumps the minor version. Entries list the changes and the commit id(s).

## 0.21.0 — 2026-10-12

Commits: `b4a9205` (b4a9205cb119bda05567ff79a78186121eb01b4b)

- `/service` now uses the live service list from the stack script (the same source as `/status`)
  instead of a hard-coded list.
- `/service` accepts either the service id or the display name shown in `/status`
  (case-insensitive, names with spaces allowed), e.g. `/service restart OpenCode V2 (secondary)`.
- Unknown service names are rejected with the current service list; `/service` without arguments
  shows the list as `id (name)`. `supervisor` is excluded.
- Stack status fetching/parsing moved to `src/service/stack-services.ts` and shared by `/status`
  and `/service`.
- i18n: removed hard-coded service list from `service.usage`; added `service.usage_with_list`
  and `service.unknown` (en, ru).
- Added versioning rule to `AGENTS.md` and this changelog.
