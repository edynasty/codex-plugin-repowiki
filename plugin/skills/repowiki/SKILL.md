---
name: repowiki
description: Use RepoWiki (.rwiki/knowledge) for fast, evidence-linked architectural context across local repositories via the RepoWiki MCP tools or rwiki CLI.
---

# RepoWiki Knowledge Workflow

When exploring or modifying a repository that contains `.rwiki/knowledge/`:

1. Start with `repowiki.overview` (or `rwiki overview`) to inspect the knowledge catalog and freshness status.
2. Use `repowiki.search` (or `rwiki search "<query>"`) to find relevant architectural and module entries before doing broad file scans.
3. Read targeted entries with `repowiki.read` (or `rwiki read <entry-id>`) and inspect cited line ranges directly in source files.
4. Always treat source files as the final authority over cached wiki entries, especially if an entry is marked `stale`.
