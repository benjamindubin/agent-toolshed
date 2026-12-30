# Changelog

## [Unreleased]

- `find` names the HTTP status for every error status of the classifier, such as 500 or 503, and not only for 4xx. It also says when the classifier sent a redirect, which it still does not follow.
- A classifier address without a path, or one that ends in `/v1/systemone` or `/v1/systemone/`, now leads to `/v1/systemone`. Before, a request could go to `/`, or a relay address could repeat the path.

## [1.1.0] - 2026-12-30

- Installed packages can offer their commands. `find`, `show`, `sources`, and `find_tool` read the [package entries](docs/reference.md#package-entries) beside your catalog, and also without one. Your catalog's entry wins. A call with `--catalog` reads that catalog alone, and the setting `packageEntries` turns them off.

## [1.0.0] - 2026-12-29

This is the first public release of agent-toolshed. See the [README](README.md) for what it does and how to use it.
