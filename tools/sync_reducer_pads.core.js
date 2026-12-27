// Copyright (c) 2026 ADX Project Contributors
// SPDX-License-Identifier: MIT
/**
 * EasyEDA Pro Reducer Pad Bridge Copper Synchronizer — Transport-Agnostic Core
 *
 * Pure EasyEDA Pro JS API (`eda.*`) script with zero Node.js or MCP wrapper
 * dependency. Runs inside any EasyEDA Pro JS execution context (for example,
 * any `easyeda-pro` MCP `invoke` tool, an extension runner, or a custom CLI
 * adapter) with `INPUT` bound in scope:
 *
 *   const INPUT = {
 *     catalog: <contents of spec/catalog.json>,
 *     opts: {
 *       project: null,      // optional project UUID to open before syncing
 *       dryRun: false,      // inspect only; do not modify PCB
 *       cleanOnly: false,   // remove tool-managed bridge fills only
 *       noDrc: false        // skip live PCB DRC check after sync
 *     }
 *   };
 *
 * Returns a structured JSON sync report object.
 */

const NL = String.fromCharCode(10);
const MM_TO_MIL = 39.37007874015748;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const snap = (v) => Math.round(v * 1000) / 1000;

const _input = (typeof INPUT !== "undefined" && INPUT) ? INPUT : {};
const _opts = _input.opts || {};
const _catalogDevices = Array.isArray(_input.catalog?.devices) ? _input.catalog.devices : [];

// Build quick lookup from catalog by device name & footprint name
const byName = {};
for (const d of _catalogDevices) {
  byName[d.name.toUpperCase()] = d;
  byName[d.footprint_name.toUpperCase()] = d;
}

if (_opts.project) {
  await eda.dmt_Project.openProject(_opts.project);
  await sleep(3000);
  if (eda.dmt_Project.waitForReady) await eda.dmt_Project.waitForReady();
}

// Ensure a PCB document is active
const curSrcProbe = String((await eda.sys_FileManager.getDocumentSource().catch(() => "")) || "");
if (!curSrcProbe.includes('"docType":"PCB"')) {
  const pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
  if (!pcbs || pcbs.length === 0) throw new Error("No PCB document found in project.");
  await eda.dmt_EditorControl.openDocument(pcbs[0].uuid);
  await sleep(2000);
}

const curProjInfo = await eda.dmt_Project.getCurrentProjectInfo().catch(() => null);

// Identify a Reducer Pad component and resolve its (w1Mm, w2Mm, category)
const resolveReducerMeta = (compObj, rawAttrMap, pad1, pad2) => {
  const ref = String(compObj.getState_Designator?.() || "");
  const other = compObj.getState_OtherProperty?.() || {};
  const merged = { ...rawAttrMap, ...other };
  let devName = "";
  let fpName = "";
  try {
    if (merged.DeviceName) {
      const parsed = typeof merged.DeviceName === "string" ? JSON.parse(merged.DeviceName) : merged.DeviceName;
      devName = String(parsed?.name || "");
    }
  } catch { devName = String(merged.DeviceName || ""); }
  try {
    if (merged.FootprintName) {
      const parsed = typeof merged.FootprintName === "string" ? JSON.parse(merged.FootprintName) : merged.FootprintName;
      fpName = String(parsed?.name || "");
    }
  } catch { fpName = String(merged.FootprintName || ""); }

  const fpState = String(compObj.getState_FootprintName?.() || merged.Footprint || fpName || "");
  const nameState = String(compObj.getState_Name?.() || devName || "");

  const adxType = String(merged.ADX_Type || "");
  const isReducer =
    adxType === "ReducerPad" ||
    /^ADX_(?:FP_)?(?:RED|STAR_TIE)/i.test(fpState) ||
    /^ADX_(?:RED|STAR_TIE)/i.test(nameState) ||
    /^ADX_(?:RED|STAR_TIE)/i.test(devName);

  if (!isReducer) return null;

  // 1) Exact catalog match
  const catHit =
    byName[nameState.toUpperCase()] ||
    byName[devName.toUpperCase()] ||
    byName[fpState.toUpperCase()] ||
    null;
  if (catHit) {
    return {
      ref,
      deviceName: nameState || devName || catHit.name,
      footprintName: fpState || catHit.footprint_name,
      category: catHit.category,
      w1Mm: catHit.geometry_mm.wide_width,
      w2Mm: catHit.geometry_mm.thin_width,
      source: "catalog",
    };
  }

  // 2) Custom attributes ADX_Wide_mm / ADX_Thin_mm
  if (merged.ADX_Wide_mm && merged.ADX_Thin_mm) {
    return {
      ref,
      deviceName: nameState || devName,
      footprintName: fpState,
      category: String(merged.ADX_Category || "reducer"),
      w1Mm: Number(merged.ADX_Wide_mm),
      w2Mm: Number(merged.ADX_Thin_mm),
      source: "attributes",
    };
  }

  // 3) Name pattern ADX_RED_150_020 or ADX_FP_RED_150_020
  const m = (nameState + " " + devName + " " + fpState).match(/RED_(\d{3})_(\d{3})/i);
  if (m) {
    return {
      ref,
      deviceName: nameState || devName,
      footprintName: fpState,
      category: "reducer",
      w1Mm: Number(m[1]) / 100,
      w2Mm: Number(m[2]) / 100,
      source: "name_pattern",
    };
  }

  // 4) Fallback from live pad dimensions (RECT [type, L_mil, W_mil, r])
  const padW = (p) => {
    const arr = p?.pad;
    if (Array.isArray(arr) && arr.length >= 3) return Number(arr[2]) / MM_TO_MIL;
    return 0.25;
  };
  return {
    ref,
    deviceName: nameState || devName,
    footprintName: fpState,
    category: /STAR/i.test(nameState + fpState) ? "star_tie" : "reducer",
    w1Mm: snap(padW(pad1)),
    w2Mm: snap(padW(pad2)),
    source: "pad_geometry",
  };
};

// Parse COMPONENT raw attrs from .epcb so DeviceName & custom attrs are always visible
const rawInit = String((await eda.sys_FileManager.getDocumentSource()) || "");
const compRawAttrs = {};
for (const line of rawInit.split(/\r?\n/)) {
  if (line.startsWith('{"type":"COMPONENT"')) {
    const parts = line.split("||");
    if (parts.length === 2) {
      try {
        const head = JSON.parse(parts[0]);
        const body = JSON.parse(parts[1].replace(/\|$/, ""));
        compRawAttrs[head.id] = body.attrs || {};
      } catch {}
    }
  }
}

// Scan all PCB components
const allComps = (await eda.pcb_PrimitiveComponent.getAll()) || [];
const detected = [];
const warnings = [];
for (const c of allComps) {
  const cid = c.getState_PrimitiveId();
  const ref = String(c.getState_Designator?.() || "");
  const layer = c.getState_Layer?.();
  const ps = (await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(cid)) || [];
  const pads = ps.map((p) => ({
    num: String(p.getState_PadNumber?.() ?? ""),
    net: String(p.getState_Net?.() ?? ""),
    layer: p.getState_Layer?.(),
    x: snap(p.getState_X?.()),
    y: snap(p.getState_Y?.()),
    pad: p.getState_Pad?.(),
  }));
  const p1 = pads.find((p) => p.num === "1");
  const p2 = pads.find((p) => p.num === "2");
  const meta = resolveReducerMeta(c, compRawAttrs[cid] || {}, p1, p2);
  if (!meta) {
    if (/^(?:[A-Z]_)?NT\d+$/i.test(ref)) {
      warnings.push({
        ref,
        code: "UNRECOGNIZED_NT_DESIGNATOR",
        message: "Designator matches NT reducer naming but component is not tagged as ADX ReducerPad.",
      });
    }
    continue;
  }

  if (pads.length !== 2 || !p1 || !p2) {
    warnings.push({ ref, code: "INVALID_PAD_COUNT", padCount: pads.length });
    continue;
  }
  if (layer !== 1 && layer !== 2) {
    warnings.push({ ref, code: "UNSUPPORTED_LAYER", layer });
    continue;
  }

  let status = "READY";
  if (!p1.net || !p2.net) status = "SKIPPED_UNCONNECTED";
  else if (p1.net === p2.net) status = "SKIPPED_SAME_NET";

  detected.push({
    ...meta,
    compId: cid,
    layer,
    x: snap(c.getState_X?.()),
    y: snap(c.getState_Y?.()),
    rotation: c.getState_Rotation?.(),
    p1,
    p2,
    status,
  });
}

// Identify existing tool-managed bridge fills by matching isBridgingCopper===true AND
// networkList pair belonging to any READY Reducer Pad (version-invariant, preserves manual bridges).
const netPairKey = (nets) => [...new Set((nets || []).filter(Boolean))].sort().join("||");
const managedPairKeys = new Set(
  detected
    .filter((d) => d.status === "READY")
    .map((d) => netPairKey([d.p1.net, d.p2.net]))
);

const managedFillIds = [];
let manualBridgeFillsPreserved = 0;
for (const line of rawInit.split(/\r?\n/)) {
  if (line.startsWith('{"type":"FILL"')) {
    const parts = line.split("||");
    if (parts.length === 2) {
      try {
        const head = JSON.parse(parts[0]);
        const body = JSON.parse(parts[1].replace(/\|$/, ""));
        if (body.isBridgingCopper === true) {
          const k = netPairKey(body.networkList);
          if (managedPairKeys.has(k)) managedFillIds.push(head.id);
          else manualBridgeFillsPreserved++;
        }
      } catch {}
    }
  }
}

// Step B-0: Pre-check bridge corridors for foreign TRACKs (same layer) or any VIAs (all layers)
// crossing the pad-to-pad gap before creating bridge copper fills.
// (V4.1.105 DRC does not flag pre-existing or API-placed VIAs inside PROHIBIT regions.)
const makePolygonPts = (p1, p2, w1Mm, w2Mm) => {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const h1 = (w1Mm * MM_TO_MIL) / 2.0;
  const h2 = (w2Mm * MM_TO_MIL) / 2.0;
  return [
    snap(p1.x + nx * h1), snap(p1.y + ny * h1), "L",
    snap(p2.x + nx * h2), snap(p2.y + ny * h2),
    snap(p2.x - nx * h2), snap(p2.y - ny * h2),
    snap(p1.x - nx * h1), snap(p1.y - ny * h1),
    snap(p1.x + nx * h1), snap(p1.y + ny * h1),
  ];
};

const ptToSegDist = (px, py, x1, y1, x2, y2) => {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const l2 = vx * vx + vy * vy;
  if (l2 === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * vx + (py - y1) * vy) / l2));
  return Math.hypot(px - (x1 + t * vx), py - (y1 + t * vy));
};

const segsIntersect = (ax, ay, bx, by, cx, cy, dx, dy) => {
  const cross = (px, py, qx, qy, rx, ry) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const d1 = cross(ax, ay, bx, by, cx, cy);
  const d2 = cross(ax, ay, bx, by, dx, dy);
  const d3 = cross(cx, cy, dx, dy, ax, ay);
  const d4 = cross(cx, cy, dx, dy, bx, by);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
};

const segToSegDist = (ax, ay, bx, by, cx, cy, dx, dy) => {
  if (segsIntersect(ax, ay, bx, by, cx, cy, dx, dy)) return 0;
  return Math.min(
    ptToSegDist(ax, ay, cx, cy, dx, dy),
    ptToSegDist(bx, by, cx, cy, dx, dy),
    ptToSegDist(cx, cy, ax, ay, bx, by),
    ptToSegDist(dx, dy, ax, ay, bx, by)
  );
};

// Check distance from a point/segment to the bridge centerline between inner pad edges
const scanCorridorBlockers = (items, rawSrc) => {
  const ready = items.filter((d) => d.status === "READY");
  if (ready.length === 0) return [];
  const lines = [];
  const vias = [];
  for (const ln of rawSrc.split(/\r?\n/)) {
    if (ln.startsWith('{"type":"LINE"')) {
      const ps = ln.split("||");
      if (ps.length === 2) {
        try {
          const head = JSON.parse(ps[0]);
          const b = JSON.parse(ps[1].replace(/\|$/, ""));
          if (typeof b.startX === "number" && typeof b.endX === "number") {
            lines.push({
              id: head.id,
              layer: b.layerId,
              net: String(b.netName || ""),
              x1: b.startX, y1: b.startY, x2: b.endX, y2: b.endY,
              halfW: (Number(b.width || 0) / 2.0),
            });
          }
        } catch {}
      }
    } else if (ln.startsWith('{"type":"VIA"')) {
      const ps = ln.split("||");
      if (ps.length === 2) {
        try {
          const head = JSON.parse(ps[0]);
          const b = JSON.parse(ps[1].replace(/\|$/, ""));
          if (typeof b.centerX === "number" && typeof b.centerY === "number") {
            vias.push({
              id: head.id,
              net: String(b.netName || ""),
              x: b.centerX, y: b.centerY,
              radius: Number(b.viaDiameter || 0) / 2.0,
            });
          }
        } catch {}
      }
    }
  }
  const blockers = [];
  for (const item of ready) {
    const dx = item.p2.x - item.p1.x;
    const dy = item.p2.y - item.p1.y;
    const len = Math.hypot(dx, dy) || 1;
    // Shrink inward along axis by a small margin so stubs terminating cleanly at pads don't false-trigger
    const ux = dx / len;
    const uy = dy / len;
    const padHalf = Math.min(len * 0.2, 6); // ~0.15 mm inset inside pad center
    const ax = item.p1.x + ux * padHalf;
    const ay = item.p1.y + uy * padHalf;
    const bx = item.p2.x - ux * padHalf;
    const by = item.p2.y - uy * padHalf;
    const corridorHalfW = (Math.max(item.w1Mm, item.w2Mm) * MM_TO_MIL) / 2.0;

    for (const v of vias) {
      const dist = ptToSegDist(v.x, v.y, item.p1.x, item.p1.y, item.p2.x, item.p2.y);
      if (dist <= corridorHalfW + v.radius) {
        blockers.push({
          ref: item.ref,
          code: "BRIDGE_PATH_BLOCKED_VIA",
          viaId: v.id,
          viaNet: v.net,
          x: snap(v.x),
          y: snap(v.y),
          distMil: snap(dist),
        });
      }
    }
    for (const l of lines) {
      if (l.layer !== item.layer) continue;
      if (l.net === item.p1.net || l.net === item.p2.net) continue;
      const dist = segToSegDist(ax, ay, bx, by, l.x1, l.y1, l.x2, l.y2);
      if (dist <= corridorHalfW + l.halfW) {
        blockers.push({
          ref: item.ref,
          code: "BRIDGE_PATH_BLOCKED_TRACK",
          lineId: l.id,
          trackNet: l.net,
          layer: l.layer,
          distMil: snap(dist),
        });
      }
    }
  }
  return blockers;
};

const corridorBlockers = scanCorridorBlockers(detected, rawInit);
for (const b of corridorBlockers) {
  warnings.push({
    ref: b.ref,
    code: b.code,
    message: b.code === "BRIDGE_PATH_BLOCKED_VIA"
      ? `VIA (${b.viaNet || "no-net"}) at (${b.x}, ${b.y}) overlaps Reducer Pad bridge corridor.`
      : `Foreign track (${b.trackNet || "no-net"}) on layer ${b.layer} crosses Reducer Pad bridge corridor.`,
  });
}

if (_opts.dryRun) {
  return {
    mode: "dry-run",
    project: curProjInfo?.friendlyName || curProjInfo?.name || null,
    detectedCount: detected.length,
    readyCount: detected.filter((d) => d.status === "READY").length,
    existingManagedFills: managedFillIds.length,
    manualBridgeFillsPreserved,
    corridorBlockers,
    detected,
    warnings,
  };
}

// Snapshot DRC rules BEFORE any setDocumentSource() so they can be preserved/restored
const drcCfgBefore = await eda.pcb_Drc.getCurrentRuleConfiguration().catch(() => null);
const netRulesBefore = await eda.pcb_Drc.getNetRules().catch(() => null);
const regionRulesBefore = eda.pcb_Drc.getRegionRules
  ? await eda.pcb_Drc.getRegionRules().catch(() => null)
  : null;

// Step A: Delete stale tool-managed bridge fills via native API
let removedCount = 0;
for (const fid of managedFillIds) {
  try {
    await eda.pcb_PrimitiveFill.delete(fid);
    removedCount++;
  } catch {}
}

// Step B: Create fresh trapezoid/tie fills for all READY Reducer Pads (unless cleanOnly)

const created = [];
if (!_opts.cleanOnly) {
  for (const item of detected) {
    if (item.status !== "READY") continue;
    const pts = makePolygonPts(item.p1, item.p2, item.w1Mm, item.w2Mm);
    const poly = eda.pcb_MathPolygon.createPolygon(pts);
    // Create on the component's current layer (1=Top, 2=Bottom) with standard 0 width
    const f = await eda.pcb_PrimitiveFill.create(item.layer, poly, item.p1.net, 0, 1, false);
    created.push({
      ref: item.ref,
      fillId: f.getState_PrimitiveId(),
      layer: item.layer,
      nets: [item.p1.net, item.p2.net],
      w1Mm: item.w1Mm,
      w2Mm: item.w2Mm,
    });
  }
}

await eda.pcb_Document.save();
await sleep(800);

// Step C: Patch created fills in .epcb to isBridgingCopper=true & networkList=[net1, net2]
let patchedCount = 0;
if (created.length > 0) {
  const byFillId = Object.fromEntries(created.map((x) => [x.fillId, x]));
  const rawNow = String((await eda.sys_FileManager.getDocumentSource()) || "");
  const nextSrc = rawNow.split(/\r?\n/).map((line) => {
    if (line.startsWith('{"type":"FILL"')) {
      const parts = line.split("||");
      if (parts.length === 2) {
        const head = JSON.parse(parts[0]);
        const spec = byFillId[head.id];
        if (spec) {
          const body = JSON.parse(parts[1].replace(/\|$/, ""));
          body.isBridgingCopper = true;
          body.networkList = spec.nets;
          body.netName = "";
          body.preNet = "";
          patchedCount++;
          return parts[0] + "||" + JSON.stringify(body) + "|";
        }
      }
    }
    return line;
  }).join(NL);

  await eda.sys_FileManager.setDocumentSource(nextSrc);
  await sleep(1800);

  // Verify & restore DRC rules if setDocumentSource() altered anything
  if (drcCfgBefore?.config) {
    const drcCfgAfter = await eda.pcb_Drc.getCurrentRuleConfiguration().catch(() => null);
    if (JSON.stringify(drcCfgAfter?.config) !== JSON.stringify(drcCfgBefore.config)) {
      await eda.pcb_Drc.overwriteCurrentRuleConfiguration(drcCfgBefore.config).catch(() => {});
    }
  }
  if (Array.isArray(netRulesBefore)) {
    const netRulesAfter = await eda.pcb_Drc.getNetRules().catch(() => null);
    if (JSON.stringify(netRulesAfter) !== JSON.stringify(netRulesBefore)) {
      await eda.pcb_Drc.overwriteNetRules(netRulesBefore).catch(() => {});
    }
  }
  if (Array.isArray(regionRulesBefore) && regionRulesBefore.length > 0 && eda.pcb_Drc.overwriteRegionRules) {
    const regionRulesAfter = await eda.pcb_Drc.getRegionRules().catch(() => null);
    if (JSON.stringify(regionRulesAfter) !== JSON.stringify(regionRulesBefore)) {
      await eda.pcb_Drc.overwriteRegionRules(regionRulesBefore).catch(() => {});
    }
  }
}

// Step D: Rebuild all copper pours (pours respect updated bridge copper) & save
try { await eda.pcb_PrimitivePour.rebuildAllCopperRegions(); } catch {}
await eda.pcb_Document.save();
await sleep(1200);

// Step E: Read back persisted bridge fills to verify isBridgingCopper & networkList survived save
const rawFinal = String((await eda.sys_FileManager.getDocumentSource()) || "");
const persistedManaged = [];
for (const line of rawFinal.split(/\r?\n/)) {
  if (line.startsWith('{"type":"FILL"')) {
    const parts = line.split("||");
    if (parts.length === 2) {
      try {
        const head = JSON.parse(parts[0]);
        const body = JSON.parse(parts[1].replace(/\|$/, ""));
        if (body.isBridgingCopper === true && managedPairKeys.has(netPairKey(body.networkList))) {
          persistedManaged.push({ id: head.id, layer: body.layerId, networkList: body.networkList });
        }
      } catch {}
    }
  }
}

// Step F: Live PCB DRC check
let drcSummary = null;
if (!_opts.noDrc) {
  const drcRaw = await eda.pcb_Drc.check(true, false, true);
  const items = [];
  for (const cat of (drcRaw || [])) {
    for (const sub of (cat.list || [])) {
      for (const it of (sub.list || [])) {
        items.push({
          cat: cat.name,
          sub: sub.name,
          rule: it.ruleName,
          obj1: (it.obj1?.typeName || "") + " " + (it.obj1?.suffix || ""),
          obj2: it.obj2 ? ((it.obj2.typeName || "") + " " + (it.obj2.suffix || "")) : "",
        });
      }
    }
  }
  drcSummary = { totalErrors: items.length, items };
}

return {
  mode: _opts.cleanOnly ? "clean-only" : "sync",
  project: curProjInfo?.friendlyName || curProjInfo?.name || null,
  detectedCount: detected.length,
  readyCount: detected.filter((d) => d.status === "READY").length,
  removedStaleCount: removedCount,
  manualBridgeFillsPreserved,
  createdCount: created.length,
  patchedCount,
  persistedManagedCount: persistedManaged.length,
  persistedManaged,
  corridorBlockers,
  detected,
  warnings,
  drcSummary,
};
