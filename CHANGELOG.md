# Changelog

## [1.1.0] - 2026-12-30

- Installed packages can offer their commands. `find`, `show`, `sources`, and `find_tool` read the [package entries](docs/reference.md#package-entries) beside your catalog, and also without one. Your catalog's entry wins. A call with `--catalog` reads that catalog alone, and the setting `packageEntries` turns them off.

## [1.0.0] - 2026-12-29

This is the first public release of agent-toolshed. See the [README](README.md) for what it does and how to use it.
