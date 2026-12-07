// Builds Rosin's eyes page script: node build-eyes.mjs [node_modules dir]
// Bundles eyes-src.js with three.js, socket.io's client and prismarine-viewer's renderer into ../eyes.js.
// It needs esbuild and the minecraft folder's packages (npm ci there, plus npm i --no-save esbuild).
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

const here = dirname(fileURLToPath(import.meta.url));
const mods = resolve(process.argv[2] || join(here, "..", "node_modules"));
const require = createRequire(join(mods, "x.js"));
const esbuild = require("esbuild");
const lib = join(mods, "prismarine-viewer", "viewer", "lib");

await esbuild.build({
  entryPoints: [join(here, "eyes-src.js")],
  outfile: join(here, "..", "eyes.js"),
  absWorkingDir: resolve(here, ".."), preserveSymlinks: true,
  bundle: true, minify: true, format: "iife", target: ["es2019"], platform: "browser",
  nodePaths: [mods],
  // __dirname: prismarine-viewer's world renderer reads it before it checks for a browser (it then asks for worker.js)
  define: { global: "window", __dirname: '"."', "process.env.NODE_ENV": '"production"' },
  inject: [join(here, "process-shim.js")],
  legalComments: "none",
  plugins: [{
    name: "eyes",
    setup(b) {
      // the renderer's Node-only helpers have browser twins next to them
      b.onResolve({ filter: /^\.\.?\/utils(\.electron\.js)?$/ }, (a) => (a.resolveDir.startsWith(lib) ? { path: join(lib, "utils.web.js") } : undefined));
      b.onResolve({ filter: /^canvas$/ }, () => ({ path: join(here, "canvas-shim.js") }));
      b.onResolve({ filter: /^(fs|path|zlib|stream|util|events|buffer|crypto|vec3)$/ }, (a) => {
        if (a.path === "vec3" || a.path === "events" || a.path === "buffer") return undefined;
        return { path: a.path, namespace: "empty" };
      });
      b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "module.exports = {}" }));
    },
  }],
}).then((r) => { if (!existsSync(join(here, "..", "eyes.js"))) throw new Error("no output"); console.log("built eyes.js", r.warnings.length, "warnings"); });
