import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const source = path.join(root, '.output/chrome-mv3');
const destinations = [path.resolve(root, 'Page2AI-Full-Copy'), path.resolve(root, 'LOAD_THIS_IN_BROWSER')];
const manifest = JSON.parse(readFileSync(path.join(source, 'manifest.json'), 'utf8'));
if (manifest.host_permissions?.length || manifest.update_url) throw new Error('Refusing to package a test build or an auto-updating build');
for (const destination of destinations) {
  if (path.dirname(destination) !== root) throw new Error('Build directory must stay inside this project');
  mkdirSync(destination, { recursive: true });
  // These two dedicated build directories contain no user data or browser profiles.
  for (const entry of readdirSync(destination)) {
    const target = path.resolve(destination, entry);
    if (!target.startsWith(destination + path.sep)) throw new Error('Invalid build entry');
    rmSync(target, { recursive: true, force: true });
  }
  cpSync(source, destination, { recursive: true });
  cpSync(path.join(root, 'LICENSE'), path.join(destination, 'LICENSE'));
}
console.log(`Ready to install ${manifest.name} ${manifest.version}: ${destinations[1]}`);
