/**
 * Every path an Express app answers, as `METHOD /path` lines.
 *
 * Read from the app's own router stack rather than from the source, so it is
 * what the process actually mounts: a router left out of a profile, a second
 * alias of the API, a static directory, the fallback that serves the app. The
 * per-profile lists under docs/route-inventory/ are generated from this, and a
 * test holds the running app to them.
 */

// Express 4 keeps a mount point only as the regexp it compiled it to. For a
// plain path that regexp has one shape, and this reads the path back out of it.
function mountPath(layer) {
  if (!layer.regexp || layer.regexp.fast_slash) return '';
  return layer.regexp.source
    .replace(/^\^/, '')
    .replace(/\\\/\?\(\?=\\\/\|\$\)$/, '')
    .replace(/\\\//g, '/');
}

function routePaths(route, prefix) {
  const paths = Array.isArray(route.path) ? route.path : [route.path];
  return paths.map((p) => {
    if (p instanceof RegExp) return `${prefix}${String(p)}`;
    if (p === '/' && prefix) return prefix;
    return `${prefix}${p}`;
  });
}

export function routeInventory(app) {
  const lines = new Set();
  const walk = (stack, prefix) => {
    for (const layer of stack) {
      if (layer.route) {
        for (const p of routePaths(layer.route, prefix)) {
          for (const method of Object.keys(layer.route.methods)) lines.add(`${method.toUpperCase()} ${p}`);
        }
      } else if (layer.name === 'router' && layer.handle?.stack) {
        walk(layer.handle.stack, prefix + mountPath(layer));
      } else if (layer.name === 'serveStatic') {
        lines.add(`STATIC ${prefix + mountPath(layer) || '/'}`);
      } else if (prefix) {
        // A handler mounted with use() under a path answers everything below
        // it; the kept-pictures router is one. Recorded by its mount, since it
        // has no route of its own to name.
        lines.add(`USE ${prefix + mountPath(layer)}`);
      }
    }
  };
  walk(app._router?.stack ?? [], '');
  return [...lines].sort();
}
