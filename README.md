<!--
Copyright (c) 2026 ADX Project Contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# easyeda-reducer-pad

Reusable **Reducer Pad (tapered net-tie)** library, transport-agnostic bridge-copper synchronizer, and fail-safe manufacturing auditor for **EasyEDA Pro** — built to enforce true **`One Net, One Rule`** without DRC waivers or constraint-region sprawl.

- **Specification (SSOT):** [spec/reducer_pad_spec.md](spec/reducer_pad_spec.md) / [spec/catalog.json](spec/catalog.json)
- **EasyEDA Pro Library (`v1.1.0`):** [easyeda/adx_reducer_pad.elibz](easyeda/adx_reducer_pad.elibz) ([easyeda/manifest.json](easyeda/manifest.json))
- **Verification Report:** [report/reducer_pad_library_report.md](report/reducer_pad_library_report.md)
- **Migration / Release Checklist:** [MIGRATION_AND_REDEVELOPMENT.md](MIGRATION_AND_REDEVELOPMENT.md)

---

## Standard 7-Part Lineup (`easyeda/adx_reducer_pad.elibz` v1.1.0)

| Device Name | Symbol | Intended Use | Pin 1 (Wide) | Pin 2 (Thin) | Pitch | BOM |
| :--- | :--- | :--- | :---: | :---: | :---: | :-: |
| **`ADX_RED_150_020`** | `ADX_SYM_REDUCER_2P` | 2 A trunk → Kelvin sense / fine-pitch pin | `1.50 mm` | `0.20 mm` | `1.40 mm` | No |
| **`ADX_RED_150_025`** | `ADX_SYM_REDUCER_2P` | 2 A trunk → divider / LED / standard branch | `1.50 mm` | `0.25 mm` | `1.40 mm` | No |
| **`ADX_RED_150_030`** | `ADX_SYM_REDUCER_2P` | 2 A trunk → HotRod QFN `0.30 mm` high-current IC pin | `1.50 mm` | `0.30 mm` | `1.40 mm` | No |
| **`ADX_RED_150_040`** | `ADX_SYM_REDUCER_2P` | 2 A trunk → LDO input / medium-current branch | `1.50 mm` | `0.40 mm` | `1.40 mm` | No |
| **`ADX_RED_150_070`** | `ADX_SYM_REDUCER_2P` | 2 A trunk → USB Type-C `VBUS` (`0.70 mm` parallel pin) | `1.50 mm` | `0.70 mm` | `1.40 mm` | No |
| **`ADX_RED_040_020`** | `ADX_SYM_REDUCER_2P` | `3V3` / logic power trunk → fine-pitch pin / branch | `0.40 mm` | `0.20 mm` | `1.00 mm` | No |
| **`ADX_STAR_TIE_2P`** | `ADX_SYM_STARTIE_2P` | `AGND ↔ DGND` single-point star tie | `0.50 mm` | `0.50 mm` | `1.00 mm` | No |

---

## Quick Start

### 1. Import the library into EasyEDA Pro (one-time)
Open EasyEDA Pro → **File → Import → EasyEDA (Professional)** and import [easyeda/adx_reducer_pad.elibz](easyeda/adx_reducer_pad.elibz) into your local library.

To rebuild `.elibz` deterministically from `spec/catalog.json` (Python 3 stdlib only):
```bash
python3 tools/build_library_elibz.py
```

### 2. Place in Schematic & PCB
- Place `ADX_RED_*` or `ADX_STAR_TIE_2P` (designator prefix `NT*`) with **Pin 1** on the wide trunk net and **Pin 2** on the thin branch net.
  - **CLI/API caveat:** When creating instances via `sch_PrimitiveComponent.create()`, always pass `addIntoBom = false` explicitly (EasyEDA's JS API defaults `undefined` to `true`, overriding `device.json`).
- Place, rotate, flip (Top/Bottom), and route both nets freely in EasyEDA Pro.

### 3. Sync Bridging Copper (after placement/routing/edits)
Because EasyEDA Pro cannot store multi-net `isBridgingCopper: true` fills inside a `.efoo` footprint, bridging copper polygons must be synced on the live PCB using the **transport-agnostic core script** [tools/sync_reducer_pads.core.js](tools/sync_reducer_pads.core.js).

**Option A — Emit a standalone script for any `easyeda-pro` MCP `invoke` tool (recommended):**
```bash
node tools/sync_reducer_pads.mjs --emit-script out/sync_bundle.js
# Optional flags: --dry-run, --clean-only, --no-drc, --catalog <path>
```
Pass the generated `out/sync_bundle.js` source straight to your `easyeda-pro` MCP `invoke` tool (e.g. inside Google Antigravity IDE) and save the returned JSON as `sync_report.json`.

**Option B — Run via a compatible MCP helper CLI:**
```bash
node tools/sync_reducer_pads.mjs \
  --mcp-helper /path/to/your_mcp_call.mjs \
  --session <sessionId> \
  --report sync_report.json
# Or set EASYEDA_MCP_HELPER=/path/to/your_mcp_call.mjs
```

### 4. Fail-Safe Audit & Clean CPL Generation (Python 3 stdlib only)
Run before releasing manufacturing files to catch open/unbridged `NT*` instances, foreign tracks or VIAs invading the bridge corridor (`CHK-08`), BOM leaks, CPL leaks, and solder/paste mask openings:
```bash
python3 tools/verify_reducer_pads.py \
  --sync-report sync_report.json \
  --bom bom.csv \
  --cpl cpl_raw.xlsx \
  --out-clean-cpl cpl_clean.csv \
  --gerber gerber.zip \
  --out-json audit_report.json
```

> **Tip on `PROHIBIT` regions (`JLCEDA Pro V4.1.105`):** If you place a `PROHIBIT` region across a Reducer Pad's gap during routing, enable **`TRACK` + `COPPER` only** (do **not** enable `FILL`, or it will reject the bridging copper fill). On `V4.1.105`, `"TRACK"` also makes the GUI interactively block placing/dragging a `VIA` inside the region; `sync_reducer_pads.core.js` + `CHK-08_BRIDGE_CORRIDOR_CLEAR` catch any pre-existing or API-placed `VIA`/foreign track that slips past DRC.

---

## Repository Layout

```text
easyeda-reducer-pad/
├── README.md                           # Project overview & quick start (EN)
├── LICENSE                             # MIT (tools/) & CC-BY-4.0 (docs/specs)
├── MIGRATION_AND_REDEVELOPMENT.md      # Refactor status & release checklist
├── spec/
│   ├── reducer_pad_spec.md             # Standard specification (SSOT, EN)
│   └── catalog.json                    # Machine-readable catalog (SSOT)
├── easyeda/
│   ├── adx_reducer_pad.elibz           # EasyEDA Pro library archive (v1.1.0)
│   └── manifest.json                   # Deterministic UUIDs & SHA-256
├── tools/
│   ├── build_library_elibz.py          # Deterministic .elibz builder (MIT, stdlib only)
│   ├── sync_reducer_pads.core.js       # Pure EasyEDA Pro API sync script (MIT, zero deps)
│   ├── sync_reducer_pads.mjs           # Transport-agnostic CLI / bundle emitter (MIT)
│   └── verify_reducer_pads.py          # Fail-safe auditor, Gerber check & CPL filter (MIT, stdlib only)
└── report/
    └── reducer_pad_library_report.md   # Phase 0–4 verified constraints & E2E report (EN)
```

---

## License

- Documentation & specifications: `CC-BY-4.0`
- Tools & scripts: `MIT`
