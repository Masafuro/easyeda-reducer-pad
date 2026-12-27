<!--
Copyright (c) 2026 ADX Project Contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADX Reducer Pad Library Specification (SSOT v1.1)

- **Version:** `v1.1` (2026-12-01 — 7 standard devices including `ADX_RED_150_030` and `ADX_RED_150_070`)
- **Machine-Readable Catalog (SSOT):** [catalog.json](catalog.json)
- **Architecture:** **Option A (`SYNC`-type `.elibz` library + live PCB bridge-copper synchronizer + fail-safe `FAIL` auditor)**

---

## 1. Design Philosophy (`One Net, One Rule` & Fail-Safe)

1. **Separate electrical continuity from physical trace rules:**
   - Instead of mixing wide trunk currents and narrow branch traces inside one net name (forcing exception-heavy constraint regions), split them explicitly in the schematic using a logical `NT*` Reducer Pad component.
   - Apply uncompromising `NetClass` rules on both sides while connecting the two `NT*` pads using EasyEDA Pro's native bridging copper (`isBridgingCopper: true, networkList: [Net1, Net2]`).
2. **Zero physical component cost (BOM / CPL zero):**
   - On the fabricated PCB, a Reducer Pad is pure copper covered by solder mask, with zero paste-mask openings and zero silkscreen.
   - Excluded from BOM (`Add into BOM = no`) and stripped from CPL during the release audit (`verify_reducer_pads.py`).
3. **Structurally prevent unbridged open circuits:**
   - EasyEDA Pro cannot store multi-net bridging copper inside a `.efoo` footprint (embedded `FILL` objects become single-net `FOOTPRINT_NET` and fail DRC).
   - Therefore, live bridge-copper synchronization and fail-safe audit (`FAIL` on any missing bridge) are mandatory companions to the `.elibz` library.

---

## 2. Standard Lineup

All 7 devices use deterministic `uuid5` identifiers seeded from `catalog.json`, so rebuilding never breaks existing library references.

| Device Name | Footprint Name | Symbol | Wide `W1` (Pin 1) | Thin `W2` (Pin 2) | Pad Len `L1 / L2` | Pitch | Raw Pad Gap | Typical Use |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **`ADX_RED_150_020`** | `ADX_FP_RED_150_020` | `ADX_SYM_REDUCER_2P` | `1.50 mm` | `0.20 mm` | `0.50 / 0.40 mm` | `1.40 mm` | `0.95 mm` | 2 A trunk → Kelvin sense / fine-pitch pin |
| **`ADX_RED_150_025`** | `ADX_FP_RED_150_025` | `ADX_SYM_REDUCER_2P` | `1.50 mm` | `0.25 mm` | `0.50 / 0.40 mm` | `1.40 mm` | `0.95 mm` | 2 A trunk → divider / LED / standard branch |
| **`ADX_RED_150_030`** | `ADX_FP_RED_150_030` | `ADX_SYM_REDUCER_2P` | `1.50 mm` | `0.30 mm` | `0.50 / 0.40 mm` | `1.40 mm` | `0.95 mm` | 2 A trunk → HotRod QFN `0.30 mm` high-current IC pin |
| **`ADX_RED_150_040`** | `ADX_FP_RED_150_040` | `ADX_SYM_REDUCER_2P` | `1.50 mm` | `0.40 mm` | `0.50 / 0.40 mm` | `1.40 mm` | `0.95 mm` | 2 A trunk → LDO input / medium-current branch |
| **`ADX_RED_150_070`** | `ADX_FP_RED_150_070` | `ADX_SYM_REDUCER_2P` | `1.50 mm` | `0.70 mm` | `0.50 / 0.40 mm` | `1.40 mm` | `0.95 mm` | 2 A trunk → Type-C `VBUS` (`0.70 mm` parallel 1 A pin) |
| **`ADX_RED_040_020`** | `ADX_FP_RED_040_020` | `ADX_SYM_REDUCER_2P` | `0.40 mm` | `0.20 mm` | `0.40 / 0.35 mm` | `1.00 mm` | `0.625 mm` | `3V3` / logic power trunk → fine-pitch pin / branch |
| **`ADX_STAR_TIE_2P`** | `ADX_FP_STAR_TIE_2P` | `ADX_SYM_STARTIE_2P` | `0.50 mm` | `0.50 mm` | `0.45 / 0.45 mm` | `1.00 mm` | `0.55 mm` | `AGND ↔ DGND` single-point star ground/power tie |

### Geometry Rationale
- **Raw pad gap `>= 0.55 mm`:** Safe clearance prior to bridge sync during pre-place and interactive routing.
- **Smooth trapezoidal taper:** `1.50 → 0.20 mm` over `1.40 mm` pitch yields ~`24.9°` per side, avoiding abrupt step discontinuities.
- **Compact envelope:** At most `1.85 × 1.50 mm` (roughly `0603–0805` class), fitting near shunts and fine-pitch QFN pins.

---

## 3. Symbol, Footprint & Device Conventions

### 3.1 Pin Numbering (Strict)
- **Pin 1 (left, `x = -20` / PCB `x = -Pitch/2`):** Always **Wide** (trunk side; symbol pin name `W`, Star-Tie `A`).
- **Pin 2 (right, `x = +20` / PCB `x = +Pitch/2`):** Always **Thin** (branch side; symbol pin name `T`, Star-Tie `B`).

### 3.2 Symbol Design (`.esym`)
- `ADX_SYM_REDUCER_2P`: Asymmetric purple trapezoid (`#8800AA` outline / `#F3E5F5` fill), visually indicating wide → thin direction.
- `ADX_SYM_STARTIE_2P`: Symmetric pinched/diamond body (`#00695C` outline / `#E0F2F1` fill) indicating a single-point star tie.
- Default designator: `NT?`.

### 3.3 Footprint Design (`.efoo`)
- **Layer 1 (Top Layer):** Exactly 2 `RECT` pads (Pad 1 `L1 × W1`, Pad 2 `L2 × W2`), with no embedded copper `FILL`.
- **Solder & paste masks:** Both pads set `topSolderExpansion = bottomSolderExpansion = topPasteExpansion = bottomPasteExpansion = -3937.008` mil, with **zero drawn paste polygons on Layers 7/8** (guarantees zero openings in `.GTS/.GBS/.GTP/.GBP`).
- **Silkscreen (Layers 3/4):** Empty (zero silk-to-mask conflict).
- **Assembly layer (Layer 9):** Trapezoid / star-tie outline guide and hidden designator for clear human visual inspection in the PCB editor.

### 3.4 Device Attributes (`device.json`)
- `"Add into BOM": "no"` *(API caveat: pass `addIntoBom = false` explicitly when calling `sch_PrimitiveComponent.create()`)*
- `"Convert to PCB": "yes"`
- `"Designator": "NT?"`
- `"ADX_Type": "ReducerPad"`
- `"ADX_Category": "reducer" | "star_tie"`
- `"ADX_Wide_mm": "<W1>"` / `"ADX_Thin_mm": "<W2>"`

---

## 4. Bridge Copper Synchronization Contract

1. **Detection:** Match PCB components whose footprint name is `ADX_FP_RED_*` / `ADX_FP_STAR_*`, or whose device name/attributes match `ADX_RED_*` / `ADX_STAR_TIE_*` / `ADX_Type=ReducerPad`.
2. **Trapezoid polygon geometry:** Read each instance's live layer (Top=`1` / Bottom=`2`) and live Pad 1 / Pad 2 centers `(x1, y1)`, `(x2, y2)`. Along the unit normal `(nx, ny)` perpendicular to the pad-to-pad axis, emit a 4-vertex trapezoid using half-widths `W1/2` at Pad 1 and `W2/2` at Pad 2 (automatically follows arbitrary rotation and bottom-side flips).
3. **Version-invariant managed-fill tracking (preserves manual copper):**
   - Collect the set of live connected net pairs `{ {Pad1Net, Pad2Net} }` across detected `NT*` instances.
   - Delete and recreate **only** `FILL` primitives with `isBridgingCopper === true` whose `networkList` matches one of those pairs.
   - Do not rely on sentinel trace widths or custom fields that EasyEDA Pro may normalize on save. Manual copper pours and unrelated manual bridge fills remain untouched.
4. **DRC / region rule preservation:** Backup and restore DRC configuration (`getCurrentRuleConfiguration`, `getNetRules`, `getRegionRules`) around `setDocumentSource()`, then run `rebuildAllCopperRegions()`.

---

## 5. Schematic, Naming & Audit Conventions

- **Designator prefix:** `NT` (e.g., `NT0101`, `NT201`; optionally tagged `N_NT*` / `K_NT*` in structured naming schemes).
- **Sheet placement rule:** Place on the **branch-side sheet entrance** (the sheet using the thinner trace).
- **Recommended branch net suffixes:** `*_SNS` (Kelvin sense), `*_DIV` (voltage divider), `*_LDO` / `*_BR` (power branch), `*_LED` (LED supply branch).
- **Mandatory release audit (`verify_reducer_pads.py`):**
  1. Every detected `NT*` has exactly 1 persisted `isBridgingCopper: true` `FILL` on the matching layer with `networkList == {Pad1Net, Pad2Net}` (any missing bridge = `FAIL`).
  2. Gerber `.GTL/.GBL` contain continuous bridge-copper polygons; `.GTS/.GBS/.GTP/.GBP` have zero openings at `NT*` locations.
  3. Zero `NT*` entries in BOM, and CPL output is filtered and cross-checked against BOM into a clean UTF-8 CSV.
