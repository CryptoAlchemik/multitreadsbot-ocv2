# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html): bug fixes bump the patch
number (`0.21.0` → `0.21.1`), new features bump the minor number (`0.21.1` → `0.22.0`).
Each version lists its commit id(s) and has a matching git tag `vX.Y.Z`.

## [Unreleased]

## [0.21.0] - 2026-10-12

Commits: `b4a9205` (b4a9205cb119bda05567ff79a78186121eb01b4b)

### Added

- `/service` accepts either the service id or the display name shown in `/status`
  (case-insensitive, names with spaces allowed), e.g. `/service restart OpenCode V2 (secondary)`.
- `/service` without arguments shows the live service list as `id (name)`; `supervisor` is excluded.
- i18n keys `service.usage_with_list` and `service.unknown` (en, ru).
- Versioning rule in `AGENTS.md` and this changelog.

### Changed

- `/service` now uses the live service list from the stack script (the same source as `/status`)
  instead of a hard-coded list; unknown service names are rejected with the current list.
- Stack status fetching/parsing moved to `src/service/stack-services.ts` and shared by `/status`
  and `/service`.

### Removed

- Hard-coded service list from the `service.usage` text.

[Unreleased]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.21.0...HEAD
[0.21.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/releases/tag/v0.21.0
