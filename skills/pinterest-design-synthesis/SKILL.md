---
name: pinterest-design-synthesis
description: >-
  Curate, cull, and synthesize 100+ cross-disciplinary visual references via
  pinterest-mcp into original, high-craft web and product design systems without
  copying UI templates. Use whenever the user asks to design or redesign a
  website, UI, or brand using Pinterest MCP or visual references.
---

# Pinterest Design Synthesis (for `pinterest-mcp`)

Elite design studios do not copy web screenshots. They cast a wide,
cross-disciplinary net (100+ references across architecture, print, industrial
design, and photography), cull ruthlessly down to a handful of job-assigned
anchors, and translate extracted visual properties into concrete design tokens
and interaction rules before writing code.

This skill defines the exact workflow for using `bardiavam/pinterest-mcp`
effectively so references elevate taste instead of creating derivative templates
or visual noise.

## Workflow

### Phase 1: Define the Verbal Constraint First (Before Querying)
Never search Pinterest cold. Before calling any MCP tool, write:
1. **One-sentence brief constraint**: The exact mood, posture, and audience in
   one sentence (e.g., *"Restrained institutional engineering studio with
   tactile hardware permanence and zero startup hype."*).
2. **Semantic tension pair**: Two opposing qualities the design must balance
   (e.g., *"Monolithic architectural mass vs. hairline technical precision"*).

Reject any pin later that does not actively serve this constraint—even if it
looks impressive in isolation.

### Phase 2: Cast a 100+ Cross-Disciplinary Net (70/30 Rule)
First call `auth_ensure(require_account=false)` if using `pinterest-mcp` tools
directly—never ask the user to log in for discovery (guest mode and silent
session recovery handle it automatically).

Then call the built-in `curate_design_references` MCP tool (or run the fallback
helper script [fetch_and_sheet.mjs](./scripts/fetch_and_sheet.mjs)) to pull
**100+ unique, deduplicated pins** across 5–6 orthogonal queries and generate
numbered HTML/PNG contact sheets in one step.

- **At least 70% of queries MUST come from outside web UI**:
  1. **Architecture & Space**: spatial thresholds, structural rhythm, light and
     shadow massing.
  2. **Print, Books & Editorial Posters**: typographic hierarchy, asymmetrical
     grids, column pacing, index tables.
  3. **Industrial Design & Hardware**: surface finishes, bevels, switches,
     tactile affordances, restrained functional accents (e.g., Braun, Leica,
     architectural signage).
  4. **Photography & Materiality**: figure-ground separation, palette behavior,
     surface grain, lighting temperature.
  5. **Selective Digital Craft (<= 30% max)**: interaction paradigms and layout
     choreography—never copy page templates.
- Optionally check the user's own boards (`get_my_boards` / `get_board_pins`)
  when personal taste or saved boards are relevant.

See [curation-framework.md](./references/curation-framework.md) for query
patterns and anti-anchoring guidelines.

### Phase 3: Triage via Contact Sheet & Ruthless 3-Pass Culling
Never design directly off 100 raw pins—a wall of 100 images has no point of
view. Cull in three passes:

1. **Visual Triage (100+ -> ~15 survivors)**:
   - Run [fetch_and_sheet.mjs](./scripts/fetch_and_sheet.mjs) to fetch 100+
     pins via `pinterest-mcp` and render numbered contact sheets (e.g., 25 pins
     per sheet) so you can inspect the entire pool visually in a few image reads.
   - Eliminate low-resolution images, trendy Dribbble/template clones,
     off-brief aesthetics ("ooh, shiny" trap), and duplicate "synonym piles"
     (keep only the single strongest example of any repeated motif).
2. **Full-Resolution Inspection (~15 -> 5–6 Anchors)**:
   - Inspect the top individual survivor files directly to study surface finish,
     typography proportions, border weight, and light behavior.
3. **Assign Exactly One "Job" per Anchor**:
   Every final anchor must answer ONE distinct design question with zero
   overlap:
   - **Spatial & Grid Anchor**: section pacing, column asymmetry, whitespace
     ratio.
   - **Color & Light Anchor**: exact surface values, contrast polarity, how
     light behaves across matte/specular surfaces, single functional accent.
   - **Typography & Index Anchor**: scale contrast, tracking, tabular metadata,
     editorial alignment.
   - **Materiality & Control Anchor**: corner geometry, hairline weight, tactile
     hover/active states, hardware-inspired switches/segmented controls.
   - **Photography & Framing Anchor**: art direction, composition clearing for
     text, lighting consistency across custom visuals.

### Phase 4: Abstract into a Translation Table (Properties, Never Pixels)
Before writing HTML/CSS, translate each anchor into explicit code constraints:

| Anchor Pin | Assigned Job | Extracted Property (Why It Works) | Concrete Web / CSS Translation |
| :--- | :--- | :--- | :--- |
| Pin ID + source | Materiality | Matte anodized housing + recessed single-hue switch | Hairline `1px` rules, crisp `2px` radius, recessed segmented control, single functional accent |

Run the **Studio Coherence Test**: *"If a photographer, typographer, and
frontend engineer read only this translation table, would their work belong to
the exact same visual universe?"* If not, tighten the rules until friction is
eliminated.

### Phase 5: Execute & Visually Verify
1. Build or refine the interface strictly from the Translation Table (paired
   with `gemini-frontend-design` typography, anti-slop, and accessibility
   standards—never copying any single pin's layout verbatim).
2. Verify the rendered site visually on desktop (`1440x900`) and mobile
   (`390x844`) across themes, checking alignment, contrast, overflow, and
   whether the extracted physical/editorial qualities actually come through in
   the browser.

## Helper Script Usage

```bash
node scripts/fetch_and_sheet.mjs \
  --out ./scratch/refs \
  --limit 22 \
  --queries "query 1|query 2|query 3|query 4|query 5"
```

Outputs:
- `pins.json`: deduplicated metadata for all 100+ pins
- `downloads/`: downloaded image assets
- `contact-sheet-1.html`, `contact-sheet-2.html`, ... (and PNGs if headless
  Chromium is available) for fast visual culling.
