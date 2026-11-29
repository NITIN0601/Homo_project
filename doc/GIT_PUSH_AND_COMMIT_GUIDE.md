# Safe Git Staging and Commit Guide

This is a repository-independent workflow for reviewing and committing changes. It intentionally contains no branch name, changed-file inventory, commit plan, or worktree status snapshot.

## Before staging

```bash
git status --short
git diff --check
git diff --stat
```

Review the changed files and confirm that unrelated work remains untouched. Never stage runtime data, credentials, bearer tokens, local `.env` files, generated lock files, or clinical information.

## Stage and review narrowly

Stage only the files for one coherent change:

```bash
git add -- path/to/file
git diff --cached --check
git diff --cached --stat
git diff --cached
```

Do not use `git add .` or `git add -A` in a shared or dirty worktree. If an unintended file is staged, unstage only that path with `git restore --staged -- path/to/file`.

## Commit and push

Use a concise message that describes the change. Before pushing, inspect the branch and upstream:

```bash
git branch --show-current
git status --short
git log -1 --oneline
```

Push only the intended branch after reviewing the staged diff and confirming that no generated or sensitive data is included. This guide does not authorize committing or pushing any current workspace changes.
