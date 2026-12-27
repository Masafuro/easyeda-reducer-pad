#!/usr/bin/env node
// Copyright (c) 2026 ADX Project Contributors
// SPDX-License-Identifier: MIT
/**
 * EasyEDA Pro Reducer Pad Bridge Copper Synchronizer — Transport-Agnostic CLI
 *
 * Wraps `tools/sync_reducer_pads.core.js` without hard-coding any repository-specific
 * MCP helper. Two modes of use:
 *
 *   1. Emit a self-contained runnable EasyEDA Pro JS bundle (zero MCP wrapper needed):
 *        node tools/sync_reducer_pads.mjs --emit-script out_sync.js [--dry-run] [--clean-only]
 *      Pass the emitted script directly to any `easyeda-pro` MCP `invoke` tool
 *      (for example, inside Google Antigravity IDE or another MCP client).
 *
 *   2. Execute directly via a user-supplied bridge helper script:
 *        node tools/sync_reducer_pads.mjs --mcp-helper /path/to/mcp_call.mjs --session <id>
 *      (or set EASYEDA_MCP_HELPER=/path/to/mcp_call.mjs).
 *      The helper must support the standard commands:
 *        doctor {}, open {}, session.list {}, session.close { session, destroy },
 *        and: invoke --session <id> --file <script.js> --timeout <ms>
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const TOOLS_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname));
const ROOT_DIR = path.resolve(TOOLS_DIR, "..");
const DEFAULT_CATALOG_PATH = path.join(ROOT_DIR, "spec/catalog.json");
const CORE_SCRIPT_PATH = path.join(TOOLS_DIR, "sync_reducer_pads.core.js");

function parseArgs(argv) {
  const opts = {
    session: null,
    project: null,
    dryRun: false,
    cleanOnly: false,
    noDrc: false,
    reportPath: null,
    emitScript: null,
    catalogPath: DEFAULT_CATALOG_PATH,
    mcpHelper: process.env.EASYEDA_MCP_HELPER || null,
    timeoutMs: 90000,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--session" && argv[i + 1]) opts.session = argv[++i];
    else if (a === "--project" && argv[i + 1]) opts.project = argv[++i];
    else if (a === "--report" && argv[i + 1]) opts.reportPath = path.resolve(argv[++i]);
    else if (a === "--emit-script" && argv[i + 1]) opts.emitScript = path.resolve(argv[++i]);
    else if (a === "--catalog" && argv[i + 1]) opts.catalogPath = path.resolve(argv[++i]);
    else if (a === "--mcp-helper" && argv[i + 1]) opts.mcpHelper = path.resolve(argv[++i]);
    else if (a === "--timeout" && argv[i + 1]) opts.timeoutMs = Number(argv[++i]);
    else if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--clean-only") opts.cleanOnly = true;
    else if (a === "--no-drc") opts.noDrc = true;
    else if (a === "-h" || a === "--help") {
      console.log(`Usage:
  node tools/sync_reducer_pads.mjs --emit-script <out.js> [options]
  node tools/sync_reducer_pads.mjs --mcp-helper <helper.mjs> --session <id> [options]
  EASYEDA_MCP_HELPER=<helper.mjs> node tools/sync_reducer_pads.mjs --project <uuid> [options]

Options:
  --emit-script <path>  Write standalone INPUT + core JS script (no MCP helper required)
  --mcp-helper <path>   Path to compatible EasyEDA Pro MCP CLI helper (or EASYEDA_MCP_HELPER)
  --catalog <path>      Path to catalog.json (default: spec/catalog.json)
  --session <id>        Target active EasyEDA Pro session ID
  --project <uuid>      Open project UUID in an isolated session (closed after run)
  --dry-run             Inspect Reducer Pads and planned bridges without modifying PCB
  --clean-only          Remove existing tool-managed bridge copper fills only
  --no-drc              Skip live PCB DRC check after syncing
  --report <path>       Save JSON sync report to file
  --timeout <ms>        MCP invoke timeout in ms (default: 90000)`);
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  return opts;
}

function buildRunnableScript(catalog, opts) {
  const coreSource = fs.readFileSync(CORE_SCRIPT_PATH, "utf8");
  const inputPayload = {
    catalog,
    opts: {
      project: opts.project || null,
      dryRun: Boolean(opts.dryRun),
      cleanOnly: Boolean(opts.cleanOnly),
      noDrc: Boolean(opts.noDrc),
    },
  };
  return `const INPUT = ${JSON.stringify(inputPayload)};\n\n${coreSource}`;
}

function mcpCall(helperPath, cmdPath, inputObj = {}) {
  const stdout = execFileSync("node", [helperPath, cmdPath, JSON.stringify(inputObj)], {
    encoding: "utf8",
    maxBuffer: 40 * 1024 * 1024,
  });
  return JSON.parse(stdout);
}

function mcpInvoke(helperPath, session, scriptText, timeoutMs = 90000) {
  const tmpFile = path.join(os.tmpdir(), `easyeda_reducer_sync_${Date.now()}_${process.pid}.js`);
  fs.writeFileSync(tmpFile, scriptText, "utf8");
  try {
    const stdout = execFileSync(
      "node",
      [helperPath, "invoke", "--session", session, "--file", tmpFile, "--timeout", String(timeoutMs)],
      { encoding: "utf8", maxBuffer: 40 * 1024 * 1024 }
    );
    const parsed = JSON.parse(stdout);
    if (parsed?.ok === false) throw new Error(JSON.stringify(parsed));
    return parsed?.data?.result ?? parsed?.data ?? parsed;
  } finally {
    try { fs.unlinkSync(tmpFile); } catch {}
  }
}

async function main() {
  const opts = parseArgs(process.argv);
  const catalog = JSON.parse(fs.readFileSync(opts.catalogPath, "utf8"));
  const runnableScript = buildRunnableScript(catalog, opts);

  if (opts.emitScript) {
    fs.mkdirSync(path.dirname(opts.emitScript), { recursive: true });
    fs.writeFileSync(opts.emitScript, runnableScript, "utf8");
    console.log(`[EMIT OK] Wrote standalone EasyEDA Pro sync script to ${opts.emitScript}`);
    console.log("  Pass this file/source directly to any easyeda-pro MCP `invoke` tool.");
    return;
  }

  if (!opts.mcpHelper) {
    throw new Error(
      "No --mcp-helper (or EASYEDA_MCP_HELPER) provided. Use --emit-script <out.js> to generate a transport-agnostic script for your easyeda-pro MCP `invoke` tool, or pass --mcp-helper <path>."
    );
  }
  if (!fs.existsSync(opts.mcpHelper)) {
    throw new Error(`MCP helper not found: ${opts.mcpHelper}`);
  }

  // Check bridge health first
  const doc = mcpCall(opts.mcpHelper, "doctor", {});
  if (!doc?.data?.connected) {
    throw new Error(`EasyEDA Pro bridge not connected: ${JSON.stringify(doc)}`);
  }

  let session = opts.session;
  let ownsSession = false;

  if (!session && opts.project) {
    const openResp = mcpCall(opts.mcpHelper, "open", {});
    session = openResp?.data?.sessionId || openResp?.data?.session || openResp?.sessionId;
    if (!session) throw new Error(`Failed to open isolated session: ${JSON.stringify(openResp)}`);
    ownsSession = true;
    await new Promise((r) => setTimeout(r, 2500));
  }

  if (!session) {
    const sl = mcpCall(opts.mcpHelper, "session.list", {});
    const alive = (sl?.data || []).filter((s) => s.status === "alive");
    const withProj = alive.filter((s) => s.path || (s.title && s.title.includes("|")));
    if (withProj.length === 1) {
      session = withProj[0].sessionId;
      console.log(`[SYNC] Auto-selected active session: ${session} (${withProj[0].title})`);
    } else {
      console.error("[SYNC] Multiple or zero active project sessions found. Please pass --session <id> or --project <uuid>.");
      for (const s of alive) {
        console.error(`  - ${s.sessionId} [${s.origin}] ${s.title || "(no title)"} ${s.path || ""}`);
      }
      process.exit(2);
    }
  }

  try {
    const result = mcpInvoke(opts.mcpHelper, session, runnableScript, opts.timeoutMs);

    if (opts.reportPath) {
      fs.mkdirSync(path.dirname(opts.reportPath), { recursive: true });
      fs.writeFileSync(opts.reportPath, JSON.stringify(result, null, 2) + "\n", "utf8");
    }

    console.log(`[SYNC OK] Project=${result.project || "(active)"} mode=${result.mode}`);
    console.log(`  Detected Reducer Pads : ${result.detectedCount} (READY=${result.readyCount})`);
    console.log(`  Removed stale bridges : ${result.removedStaleCount ?? 0} | Manual bridges preserved: ${result.manualBridgeFillsPreserved}`);
    if (result.mode === "sync") {
      console.log(`  Created / Patched / Persisted : ${result.createdCount} / ${result.patchedCount} / ${result.persistedManagedCount}`);
      if (result.drcSummary) {
        console.log(`  Live PCB DRC Errors   : ${result.drcSummary.totalErrors}`);
      }
    }
    if (result.warnings?.length) {
      console.log("  Warnings:", JSON.stringify(result.warnings));
    }
    if (result.corridorBlockers?.length) {
      console.error(`[SYNC ERROR] ${result.corridorBlockers.length} bridge corridor blocker(s) detected (foreign track or VIA in pad gap)!`);
      process.exitCode = 1;
    }
    if (result.mode === "sync" && result.persistedManagedCount !== result.readyCount) {
      console.error("[SYNC ERROR] Persisted bridge count does not match READY Reducer Pad count!");
      process.exitCode = 1;
    }
  } finally {
    if (ownsSession && session) {
      mcpCall(opts.mcpHelper, "session.close", { session, destroy: true });
    }
  }
}

main().catch((err) => {
  console.error("[SYNC FATAL]", err?.message || err);
  process.exit(1);
});
