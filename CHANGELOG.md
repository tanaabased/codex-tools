## {{ UNRELEASED_VERSION }} - [{{ UNRELEASED_DATE }}]({{ UNRELEASED_LINK }})

## v1.2.1 - [December 16, 2026](https://github.com/tanaabased/codex-tools/releases/tag/v1.2.1)

- Updated `cloud package` and `cloud verify` to accept Markdown links to directories within the same skill. Images and icons still require files. [#53](https://github.com/tanaabased/codex-tools/issues/53) [#54](https://github.com/tanaabased/codex-tools/pull/54)

## v1.2.0 - [December 15, 2026](https://github.com/tanaabased/codex-tools/releases/tag/v1.2.0)

- Added `render` to `build.config.js` so `cloud package` can replace placeholders in selected skill files with fixed or computed values. [#51](https://github.com/tanaabased/codex-tools/issues/51) [#52](https://github.com/tanaabased/codex-tools/pull/52)
- Updated `cloud verify` to check rendered files against `rendered-files.json` without rerunning value functions. [#51](https://github.com/tanaabased/codex-tools/issues/51) [#52](https://github.com/tanaabased/codex-tools/pull/52)

## v1.1.0 - [November 21, 2026](https://github.com/tanaabased/codex-tools/releases/tag/v1.1.0)

### New features

- Added `cloud package` to prepare skills in place for Codex Cloud and `cloud verify` to check an extracted release against its source checkout. [#43](https://github.com/tanaabased/codex-tools/issues/43) [#44](https://github.com/tanaabased/codex-tools/pull/44)
- Added the `tanaab-codex-tools` skill to guide CLI and library use, Cloud packaging, and release verification. [#49](https://github.com/tanaabased/codex-tools/issues/49) [#50](https://github.com/tanaabased/codex-tools/pull/50)

### Bug fixes

- Fixed CLI command validation so unsupported subcommands fail before any operation runs. Use `cache check` and `cache sync` for cache operations. [#44](https://github.com/tanaabased/codex-tools/pull/44)
- Fixed Cloud link checks in skill templates so placeholders such as `DOCS_URL` and `{{ docs.url }}` pass while broken file links still fail. [#47](https://github.com/tanaabased/codex-tools/issues/47) [#48](https://github.com/tanaabased/codex-tools/pull/48)
- Fixed `status` and `doctor` for standalone plugins without `package.json`. [#44](https://github.com/tanaabased/codex-tools/pull/44)
- Treated an empty `CODEX_HOME` as unset so the CLI uses the default home. [#44](https://github.com/tanaabased/codex-tools/pull/44)

### Improvements

- Clarified how to run `cloud verify` when it cannot establish command inventory completeness without the source checkout. [#42](https://github.com/tanaabased/codex-tools/issues/42) [#45](https://github.com/tanaabased/codex-tools/pull/45)
- Updated agent skills to prefer the project's installed CLI and use the plugin's bundled CLI when the project has no copy. [#49](https://github.com/tanaabased/codex-tools/issues/49) [#50](https://github.com/tanaabased/codex-tools/pull/50)

### Developer notes

- Added command-by-command CLI examples and library usage examples for ESM and CommonJS. [#49](https://github.com/tanaabased/codex-tools/issues/49) [#50](https://github.com/tanaabased/codex-tools/pull/50)
- Included `.bun-version` and `.node-version` in the npm package so consumers can find the tested runtime versions. [#50](https://github.com/tanaabased/codex-tools/pull/50)

## v1.0.3 - [September 26, 2026](https://github.com/tanaabased/codex-tools/releases/tag/v1.0.3)

- Fixed `codex-tools install` to reconcile existing local plugins to the selected source version without rewriting the source manifest. [#38](https://github.com/tanaabased/codex-tools/issues/38) [#39](https://github.com/tanaabased/codex-tools/pull/39)

## v1.0.2 - [September 25, 2026](https://github.com/tanaabased/codex-tools/releases/tag/v1.0.2)

- Fixed plugin installation and refresh when the host Codex CLI is missing or incompatible. [#37](https://github.com/tanaabased/codex-tools/pull/37)

## v1.0.1 - [September 25, 2026](https://github.com/tanaabased/codex-tools/releases/tag/v1.0.1)

- Fixed local plugin installation through symlinked home and marketplace paths. [#32](https://github.com/tanaabased/codex-tools/pull/32)
- Fixed stable npm releases to update `edge` alongside `latest`. [#31](https://github.com/tanaabased/codex-tools/pull/31)
- Removed separate GitHub Release plugin archives; the Codex plugin ships in the npm package. [#34](https://github.com/tanaabased/codex-tools/pull/34)
- Updated CLI integration tests to self-contained Leia examples on macOS and Ubuntu. [#32](https://github.com/tanaabased/codex-tools/pull/32) [#34](https://github.com/tanaabased/codex-tools/pull/34)

## v1.0.0 - [September 21, 2026](https://github.com/tanaabased/codex-tools/releases/tag/v1.0.0)

### Plugin installation and refresh

- Added automatic personal marketplace setup for local plugins while preserving existing entries and source mappings. [#9](https://github.com/tanaabased/codex-tools/pull/9)
- Added local plugin installation through Codex, with installation and enablement readback. [#9](https://github.com/tanaabased/codex-tools/pull/9)
- Added local source refresh with cachebuster versions and native reinstallation, without requiring a new package release. [#10](https://github.com/tanaabased/codex-tools/pull/10)
- Added npm plugin installation from exact versions, tags, or ranges, recording the resolved release and registry. [#11](https://github.com/tanaabased/codex-tools/pull/11)
- Added npm refresh that retains the installed release pin; use `install` to select a newer release. [#11](https://github.com/tanaabased/codex-tools/pull/11)

### Cache inspection and synchronization

- Added `cache check` and `cache sync` for consumer-defined managed paths or whole-tree payloads, with configurable exclusions. [#7](https://github.com/tanaabased/codex-tools/pull/7)
- Added explicit raw-target creation and configurable missing-installation checks for existing repository integrations. [#7](https://github.com/tanaabased/codex-tools/pull/7)
- Added preservation of unmanaged files, excluded content, executable modes, and unchanged files during cache synchronization. [#7](https://github.com/tanaabased/codex-tools/pull/7)
- Added read-only `status` and `doctor` commands for plugin identity, registration, enablement, and payload drift. [#7](https://github.com/tanaabased/codex-tools/pull/7)
- Fixed explicit whole-tree selection when a consumer otherwise declares managed paths. [#27](https://github.com/tanaabased/codex-tools/pull/27)

### CLI, library, and agent skills

- Added a Node CLI with JSON output, environment defaults, explicit option precedence, and diagnostics on stderr. [#21](https://github.com/tanaabased/codex-tools/pull/21) [#27](https://github.com/tanaabased/codex-tools/pull/27)
- Added CLI and API references, executable examples, and guides for cache ownership, npm pinning, and recovery. [#23](https://github.com/tanaabased/codex-tools/pull/23) [#25](https://github.com/tanaabased/codex-tools/pull/25)
- Added setup and maintenance skills for Codex and compatible OpenClaw bundles, both invoking the packaged CLI. [#26](https://github.com/tanaabased/codex-tools/pull/26) [#29](https://github.com/tanaabased/codex-tools/pull/29)
- Added typed ESM and CommonJS APIs for installation, refresh, inspection, cache comparison, and synchronization. [#20](https://github.com/tanaabased/codex-tools/pull/20) [#21](https://github.com/tanaabased/codex-tools/pull/21)

### Safety and verification

- Added `--dry-run` plans for installation, refresh, and synchronization without writes or child processes. [#7](https://github.com/tanaabased/codex-tools/pull/7) [#9](https://github.com/tanaabased/codex-tools/pull/9) [#10](https://github.com/tanaabased/codex-tools/pull/10) [#11](https://github.com/tanaabased/codex-tools/pull/11)
- Added guards against ambiguous targets, overlapping roots, conflicting marketplace entries, and unsafe cache replacement. [#7](https://github.com/tanaabased/codex-tools/pull/7) [#9](https://github.com/tanaabased/codex-tools/pull/9)
- Added npm failure redaction and partial-effect reporting so failed operations retain useful diagnostics without promising rollback. [#10](https://github.com/tanaabased/codex-tools/pull/10) [#11](https://github.com/tanaabased/codex-tools/pull/11)
- Added packed-package checks for Node consumers, type exports, bundled skills, and assets, plus isolated native Codex probes. [#22](https://github.com/tanaabased/codex-tools/pull/22) [#26](https://github.com/tanaabased/codex-tools/pull/26)
- Fixed native discovery verification to require exact, enabled skill names in the requested directory. [#30](https://github.com/tanaabased/codex-tools/pull/30)

## v1.0.0-beta.1 - [September 21, 2026](https://github.com/tanaabased/codex-tools/releases/tag/v1.0.0-beta.1)

- Added Codex plugin installation from local source and npm with automatic marketplace setup. [#9](https://github.com/tanaabased/codex-tools/pull/9) [#11](https://github.com/tanaabased/codex-tools/pull/11)
- Added installation diagnostics, dry runs, and consumer-defined cache comparison and synchronization. [#7](https://github.com/tanaabased/codex-tools/pull/7)
- Added local plugin refresh through Codex's native reinstall flow. [#10](https://github.com/tanaabased/codex-tools/pull/10)
- Added setup and maintenance skills backed by the packaged CLI. [#26](https://github.com/tanaabased/codex-tools/pull/26)
- Added the Node CLI and typed ESM/CommonJS library distributions. [#20](https://github.com/tanaabased/codex-tools/pull/20) [#21](https://github.com/tanaabased/codex-tools/pull/21)
- Fixed explicit whole-tree cache selection when a consumer declares managed paths. [#27](https://github.com/tanaabased/codex-tools/pull/27)
