import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const source = path.join(root, '.output/chrome-mv3');
const destination = path.resolve(root, 'Page2AI-Full-Copy');
if (path.dirname(destination) !== root) throw new Error('Build directory must stay inside this project');
const manifest = JSON.parse(readFileSync(path.join(source, 'manifest.json'), 'utf8'));
if (manifest.host_permissions?.length || manifest.update_url) throw new Error('Refusing to package a test build or an auto-updating build');
mkdirSync(destination, { recursive: true });
// Replace this exact build directory only; no browser profile or user data lives here.
for (const entry of readdirSync(destination)) {
  const target = path.resolve(destination, entry);
  if (!target.startsWith(destination + path.sep)) throw new Error('Invalid build entry');
  rmSync(target, { recursive: true, force: true });
}
cpSync(source, destination, { recursive: true });
cpSync(path.join(root, 'LICENSE'), path.join(destination, 'LICENSE'));
console.log(`Packaged ${manifest.name} ${manifest.version} in ${destination}`);
