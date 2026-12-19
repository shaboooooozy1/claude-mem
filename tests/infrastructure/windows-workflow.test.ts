import { describe, it, expect } from 'bun:test';
import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { parse } from 'yaml';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '../..');
const workflowPath = path.join(projectRoot, '.github/workflows/windows.yml');

type Step = { uses?: string; run?: string; with?: Record<string, unknown> };
type Job = { permissions?: unknown; steps?: Step[] };

const raw = readFileSync(workflowPath, 'utf-8');
const workflow = parse(raw) as { permissions?: unknown; jobs: Record<string, Job> };
const steps = Object.values(workflow.jobs).flatMap((job) => job.steps ?? []);
const runScripts = steps.map((step) => String(step.run ?? '')).filter(Boolean);

describe('Windows CI workflow supply-chain hardening', () => {
  it('never runs a script fetched at run time', () => {
    const fetches = /\b(irm|iwr|Invoke-RestMethod|Invoke-WebRequest|curl|wget)\b/i;
    const executes =
      /\b(iex|Invoke-Expression)\b|\[scriptblock\]::Create|\|\s*(sudo\s+)?(sh|bash|zsh|dash|pwsh|powershell|python3?|node|bun)\b/i;
    expect(runScripts.length).toBeGreaterThan(0);
    for (const script of runScripts) {
      expect({ script, runsFetchedCode: fetches.test(script) && executes.test(script) }).toEqual({
        script,
        runsFetchedCode: false,
      });
    }
  });

  it('installs only from the committed lockfile, without install scripts', () => {
    const installs = runScripts.filter((script) => /\bnpm\s+(ci|install|i)\b/.test(script));
    expect(installs.length).toBeGreaterThan(0);
    for (const script of installs) {
      expect(script).toMatch(/\bnpm ci\b/);
      expect(script).toMatch(/--ignore-scripts\b/);
    }
  });
});
