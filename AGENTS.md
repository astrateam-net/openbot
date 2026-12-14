# Working on AstraTeam OpenBot

- Inspect the pinned upstream code before changing an integration.
- Add owned files and tests at upstream-relative paths in src. Keep changes to existing upstream files in Quilt patches and list them in patches/series.
- Keep generated files, distribution archives, private endpoints, credentials and workspace data out of Git.
- Run mise run check and exercise the assembled web build. Verify browser changes visually.
- Run mise exec -- scripts/build pop and check for a clean submodule before committing.
- Preserve upstream notices and the license in archives.
