# AGENTS.md — Standing Rules for Namma Space

All AI agents (and human contributors) working in this repo **must** follow these rules.

## Pipeline Conventions

1. **Every pipeline stage is an argparse CLI** living in `pipeline/`.
   - It reads inputs from `data/<scene>/` or `outputs/<scene>/` and writes outputs there.
   - Configuration is loaded from `configs/default.yaml` (override with `--config`).
   - Each stage prints a short, human-readable summary on success.
   - On failure, exit with **non-zero** status and an **actionable** error message
     (what went wrong + what the user should do).

2. **Scene coordinate convention** (final output):
   - Metric (units = metres).
   - Right-handed, **Y-up**, floor at `y = 0`.

## Repository Hygiene

3. **Never commit** `data/`, `outputs/`, or any file larger than 5 MB.
4. After completing any task, **update `docs/STATE.md`** with:
   - What is done.
   - Exact commands to reproduce / run.
   - Known issues or TODOs.

## Environment & Dependencies

5. Always work inside a **Python virtual environment** (`venv`).
   Tell the user before installing anything system-wide.
6. **Never guess CLI flags** — run `<tool> --help` to discover the correct syntax.
7. **Ask before adding heavy dependencies** not already listed in
   `docs/ARCHITECTURE.md` (e.g., new ML frameworks, large C++ libs).

## General

8. Favour **simple, robust** choices over clever ones.
   - **Round 1** deadline was 31 Oct 2026 (done).
   - **Round 2** deadline is **30 Nov 2026** — focus on POI tagging, pathfinding, search UI, and code cleanliness.
   - **Round 3** is 16–17 Dec 2026 (on-site at IIT Bombay).
9. Keep docs up-to-date; stale docs are worse than no docs.
10. When making scope or priority decisions, read `docs/COMPETITION.md`.
    - **Round 2** (deadline 30 Nov 2026) is judged on: spatial indexing & POI tagging, pathfinding accuracy, search UI & transition, and code cleanliness & repo setup.
    - **Round 3** (16–17 Dec 2026): on-site capture of an IIT Bombay venue, live pitch & Q&A; AR navigation is a 10% bonus.

## Deployment, Git & Viewer Rules

11. **Never deploy to or modify the Round 1 Pages project (`namma-ml-viewer`) or the workers.dev project (`namma-ml-viewer-r2`).** v2 deploys only via `scripts/deploy_v2.ps1` to `namma-space-v2`.
12. **Never push to any remote except `origin`; work only on branch `round2-backward-path`.**
13. **Key bindings & Windows tooling**:
    - Before binding a key, check the viewer's key handler and the controls modal, and update the modal.
    - Windows/PowerShell: ASCII-only console output; if a tool is not found, refresh PATH from the registry before concluding it is missing.
