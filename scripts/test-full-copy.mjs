import { spawnSync } from 'node:child_process';

// Run the committed suites sequentially because each opens a browser with its own extension.
for (const suite of ['full-copy', 'form-content', 'form-states', 'regression-fidelity', 'quality-ratio', 'product-cards', 'visibility-state', 'dynamic-controls', 'aria-patterns', 'shadow-dashboard', 'opendota-fidelity', 'amazon', 'smoke', 'agent', 'chatgpt-scroll', 'spa', 'tab-panels', 'title-dedupe', 'url-drift', 'popup', 'shortcut']) {
  const nodeArgs = suite === 'product-cards' ? ['--experimental-strip-types'] : [];
  const result = spawnSync(process.execPath, [...nodeArgs, `.e2e/e2e-${suite}.mjs`], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
