import { spawnSync } from 'node:child_process';

// Run the committed suites sequentially because each opens a browser with its own extension.
for (const suite of ['full-copy', 'form-content', 'form-states', 'regression-fidelity', 'visibility-state', 'dynamic-controls', 'aria-patterns', 'amazon', 'smoke', 'agent', 'spa', 'tab-panels', 'title-dedupe', 'url-drift', 'popup', 'shortcut']) {
  const result = spawnSync(process.execPath, [`.e2e/e2e-${suite}.mjs`], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
