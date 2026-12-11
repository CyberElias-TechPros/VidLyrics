import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Plugin } from 'vite';

/** Emit the exact production chunks needed for a fresh offline start. Weights,
 * speech runtimes and specialist decoders are not part of the install download. */
export function offlineShell(): Plugin {
  let root = '';
  return {
    name: 'vidlyrics-offline-shell', apply: 'build', enforce: 'post',
    configResolved(config) { root = config.root; },
    async writeBundle(output, bundle) {
      const directory = output.dir;
      if (!directory || !bundle['index.html']) return;
      const paths = new Set(['index.html', 'manifest.webmanifest', 'favicon.svg', 'icon-192.png']);
      const include = (name: string) => {
        if (paths.has(name)) return;
        paths.add(name);
        const chunk = bundle[name];
        if (chunk?.type === 'chunk') {
          for (const dep of chunk.imports) include(dep);
          for (const css of chunk.viteMetadata?.importedCss ?? []) paths.add(css);
        }
      };
      for (const item of Object.values(bundle)) {
        if (item.type === 'chunk' && (item.isEntry || /\/(Editor|SupportPage|GuidePage|songDemo)\.tsx?$/.test(item.facadeModuleId ?? ''))) include(item.fileName);
        if (/^assets\/(mp4box\.|decode[.-]worker-|decode-(wav|mp3)-|[^/]+\.css$)/.test(item.fileName)) include(item.fileName);
      }
      const files = [...paths].sort();
      const template = await readFile(join(root, 'public/sw.js'), 'utf8');
      const hash = createHash('sha256').update(template);
      for (const name of files) hash.update(name).update(await readFile(join(directory, name)));
      const build = { revision: hash.digest('hex').slice(0, 16), resources: files.map(path => `/${path}`) };
      await writeFile(join(directory, 'sw.js'), template.replace('/* shell build */ null', JSON.stringify(build)));
    }
  };
}
