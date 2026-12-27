<!--
Copyright (c) 2026 ADX Project Contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# EasyEDA Reducer Pad Library — Verification Report (v1.1)

- **Original Verification Date:** 2026-12-01 (staged for standalone extraction from `ADX/hardware/library/reducer_pad`)
- **Spec & Catalog:** [reducer_pad_spec.md](../spec/reducer_pad_spec.md) / [catalog.json](../spec/catalog.json)
- **Artifacts:** [adx_reducer_pad.elibz](../easyeda/adx_reducer_pad.elibz) ([manifest.json](../easyeda/manifest.json))
- **Tools:** [build_library_elibz.py](../tools/build_library_elibz.py), [sync_reducer_pads.mjs](../tools/sync_reducer_pads.mjs), [verify_reducer_pads.py](../tools/verify_reducer_pads.py)

---

## 1. Key EasyEDA Pro Technical Constraints Discovered

| Finding | Root Cause / Evidence | Adopted Design Solution |
| :--- | :--- | :--- |
| **1. Bridging copper cannot live inside a footprint** | Embedded `FILL` primitives inside `.efoo` are forced to single-net `FOOTPRINT_NET`; `isBridgingCopper` is stripped and DRC always reports `Clearance Error in the same footprint`. | **Option A:** `SYNC`-type `.elibz` + live PCB bridge-copper synchronizer + fail-safe `FAIL` auditor. |
| **2. Reusing stock `0805` leaks paste mask** | Stock `R0805` footprints contain direct-drawn paste polygons on Layer 7, so `-3937` mil pad expansion still leaves openings in `.GTP/.GBP`. | Purpose-built `.efoo` generated from scratch (zero Layer 7/8 paste polygons, zero silkscreen, Assembly outline only) → `0` openings top and bottom. |
| **3. `addIntoBom: false` still emits CPL rows** | BOM omits `NT*` cleanly, but EasyEDA Pro's `getPickAndPlaceFile()` still exports `NT*` rows. | Built-in CPL filter & BOM 100% cross-check in `verify_reducer_pads.py`, writing a clean UTF-8 CSV. |
| **4. `FILL.width` sentinel values get normalized** | EasyEDA Pro normalizes custom widths on save (e.g., `0.197` changed, causing managed-fill detection to miss). | Track managed fills by live `{Pad1Net, Pad2Net}` pair match + `isBridgingCopper === true` (version-invariant and preserves manual fills). |
| **5. CLI `sch_PrimitiveComponent.create()` default trap** | Passing `undefined` for `addIntoBom` causes the JS API default `true` to override `"Add into BOM": "no"` in `device.json`. | Always pass `addIntoBom = false` explicitly via CLI/API, and enforce BOM exclusion in `verify_reducer_pads.py`. |
| **6. `PROHIBIT` `REGION` & `VIA` behavior (`V4.1.105`)** | Neither GUI nor API has a standalone `"VIA"` flag (`prohibitType` only supports `COMPONENT`, `TRACK`, `FILL`, `COPPER`, `PLANE`). Including `FILL` blocks `isBridgingCopper` itself (`Fill Region to Prohibited Region`). With `TRACK` + `COPPER` (`[5, 7]`) on a single layer (`layerId: 1`): bridging `FILL` passes with **0 DRC errors**, same-layer tracks (foreign & same-net) trigger DRC, bottom tracks pass cleanly underneath, and **GUI interactively rejects placing/dragging a `VIA` inside `"TRACK"`-prohibited areas**. However, pre-existing or API-placed `VIA`s are not flagged by `V4.1.105` DRC. | Keep `FILL` out of any `PROHIBIT` region (`["TRACK", "COPPER"]` only), and run geometric `corridorBlockers` pre-checks inside `sync_reducer_pads.core.js` + `CHK-08_BRIDGE_CORRIDOR_CLEAR` in `verify_reducer_pads.py` to catch any foreign `TRACK` or `VIA` in the pad-to-pad gap. |

---

## 2. End-to-End Verification Summary (Isolated EasyEDA Pro Project)

*(Executed on the original `v1.0` 5-device library; `v1.1` added `ADX_RED_150_030` and `ADX_RED_150_070` using the same deterministic builder and geometry rules.)*

| Scenario | Test | Measured Result | Verdict |
| :---: | :--- | :--- | :-: |
| **T1** | EasyEDA `extractLibInfo()` import check | 5 devices / 2 symbols / 5 footprints recognized with 0 errors | **PASS** |
| **T2–T3** | Place 3× `ADX_RED_150_020` (Top 0°, Top 90°, Bottom 180°) + 4 real parts + Top/Bottom GND pours + 1 manual bridge fill; run sync Pass 1 | `Detected: 3`, `Created/Patched/Persisted: 3/3/3`, `Manual preserved: 1`, **Live DRC Errors: `0`** | **PASS** |
| **T4** | Simulate GUI move of `NT1`; run sync Pass 2 (idempotency) | `Removed stale: 3`, `Manual preserved: 1`, `Created/Patched/Persisted: 3/3/3`, **Live DRC Errors: `0`** | **PASS** |
| **T5** | Run `verify_reducer_pads.py` on exported BOM / CPL / Gerber | All 7 checks **`PASS`** (`FAIL: 0`); clean CPL contains only real parts matching BOM; `.GTS/.GBS/.GTP/.GBP` openings = **`0`**; `.GTL/.GBL` copper polygons confirmed **`3/3`** | **PASS** |
| **T6** | **Negative control (open circuit):** strip bridges via `--clean-only`, run auditor | **Exit `1` (`FAIL`)** — immediately flagged all 3 unbridged `NT1..NT3` with coordinates | **PASS** |
| **T7a** | **Negative control (`One Net, One Rule`):** route illegal `0.20 mm` trace on `TRK_WIDE` (`min=1.20 mm`) | EasyEDA Live DRC immediately reported `Physical Error (TRK_WIDE)` | **PASS** |
| **T7b** | **Negative control (bottom safety):** short Bottom `NT3` bridge fill to `GND` | EasyEDA Live DRC immediately reported `Clearance Error (Fill Region to Track)` | **PASS** |

---

## 3. Recommended Workflow Checklist

1. Import `easyeda/adx_reducer_pad.elibz` once into EasyEDA Pro.
2. Place `NT*` instances at trunk-to-branch boundaries on the schematic (explicitly pass `addIntoBom: false` when automating via API).
3. Enforce strict `One Net, One Rule` classes; after placement/routing, run bridge-copper synchronization.
4. Run `verify_reducer_pads.py` as a mandatory release gate and ship the generated clean CPL CSV.
