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

function grantsNoWrite(permissions: unknown): boolean {
  return (
    typeof permissions === 'object' &&
    permissions !== null &&
    Object.values(permissions).every((level) => level === 'read' || level === 'none')
  );
}

describe('Windows CI workflow supply-chain hardening', () => {
  it('limits the GITHUB_TOKEN to reading repository contents', () => {
    expect(grantsNoWrite(workflow.permissions)).toBe(true);
    expect((workflow.permissions as Record<string, unknown>).contents).toBe('read');
    for (const job of Object.values(workflow.jobs)) {
      if (job.permissions !== undefined) {
        expect(grantsNoWrite(job.permissions)).toBe(true);
      }
    }
  });

  it('pins every action to a full commit SHA with its version in a comment', () => {
    const usesLines = raw
      .split('\n')
      .filter((line) => /^\s*(-\s+)?uses:/.test(line))
      .filter((line) => !/uses:\s*['"]?\.\//.test(line));
    expect(usesLines.length).toBeGreaterThan(0);
    for (const line of usesLines) {
      expect(line).toMatch(/uses:\s*[\w.-]+\/[\w./-]+@[0-9a-f]{40}\s+#\s*v\d+\.\d+\.\d+\s*$/);
    }
  });

  it('does not leave the checkout token in .git/config', () => {
    const checkouts = steps.filter((step) => String(step.uses ?? '').startsWith('actions/checkout@'));
    expect(checkouts.length).toBeGreaterThan(0);
    for (const step of checkouts) {
      expect(step.with?.['persist-credentials']).toBe(false);
    }
  });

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
