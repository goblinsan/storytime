/**
 * electron-builder leaves node_modules out of extraResources whatever the
 * filter says, so the staged server's dependencies are copied into the packed
 * app here, after packing and before signing (so the signature covers them).
 * Without them the server cannot start on anyone else's computer; test a
 * packaged build from a copy outside this repository, where Node cannot find
 * the repository's own node_modules by walking up.
 */
const { cpSync, existsSync } = require('node:fs');
const path = require('node:path');

exports.default = async function afterPack(context) {
  const from = path.join(__dirname, '..', 'build', 'server', 'node_modules');
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  const to = path.join(app, 'Contents', 'Resources', 'server', 'node_modules');
  if (!existsSync(from)) throw new Error('build/server/node_modules is missing: run npm run stage first');
  cpSync(from, to, { recursive: true, verbatimSymlinks: true });
  console.log(`  • after-pack: copied the server's dependencies into ${path.relative(process.cwd(), to)}`);
};
