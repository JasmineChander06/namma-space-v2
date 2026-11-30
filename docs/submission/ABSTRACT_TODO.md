# Technical Abstract — Remaining `[FILL]` Checklist

Edit [abstract_inputs.yaml](abstract_inputs.yaml) and replace each `"[FILL]"` value below, then regenerate both PDFs.

## 1. Team Details (`abstract_inputs.yaml`)
- `team_id`: Your registered Techfest / Namma Space Team ID
- `team_name`: Your registered Team Name
- `members` (add/remove entries as needed):
  - `name`, `lead` (`true`/`false`), `college`, `year_programme` (e.g. `3rd year, B.Tech CSE`), `role`

## 2. Capture Metadata (`capture:` in `abstract_inputs.yaml`)
- `phone_model`: Exact smartphone model used to record the videos
- `venue_name`: Classroom / lecture hall name
- `city`: City where the capture took place
- `captured_by`: Member name(s) who recorded the videos
- `approx_area_sqm`: Approximate hall floor area in m² (e.g. `~55 m²`)

## 3. Tape Measurements (`tape_measurements:` in `abstract_inputs.yaml`)
- `wall_length_m`: Tape-measured longest wall-to-wall length (m)
- `wall_width_m`: Tape-measured perpendicular wall-to-wall width (m)
- `ceiling_height_m`: Tape-measured floor-to-ceiling height (m)
- `scale_error_summary`: Short summary of room wall tape check vs aligned model (e.g. `mean X.X%, max Y.Y% across 2 walls`; note `docs/NAV_EVAL.md` route tape checks `0.96 m / 7.72 m / 11.85 m` are already included)

## 4. Demo / Walkthrough Video (`links:` in `abstract_inputs.yaml`)
- `demo_video_url`: Public/unlisted link to your Round 2 walkthrough video

---

## Regenerate Both PDFs

```powershell
python scripts/build_abstract.py --live-fps "134-138 FPS @ 1262x624, 103 FPS @ 2560x1440 (RTX 4060 Laptop; docs/BLUR_REPORT.md)" --test-count "189 / 189 (11 suites)"
```

*(Outputs: `docs/submission/Technical_Abstract.pdf` [5 pages] and `docs/submission/Additional_Links_and_Prototypes.pdf` [1 page].)*
