/**
 * Copies the runner core and the executable boundary from ../runner into
 * src/shared/, so the packaged app carries them. The copies are generated and
 * not committed: runner/ is the one place they are written.
 */
import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const desk = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const shared = path.join(desk, 'src', 'shared');
await mkdir(shared, { recursive: true });
for (const file of ['core.js', 'boundary.js']) {
  await copyFile(path.join(desk, '..', 'runner', file), path.join(shared, file));
}
console.log('runner core and boundary copied to src/shared');
