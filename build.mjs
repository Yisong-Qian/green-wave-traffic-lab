import { chmod, cp, mkdir, rm, writeFile } from "node:fs/promises";
import { build } from "esbuild";

const publishToPages = process.argv.includes("--pages");
const output = publishToPages ? "docs" : "dist";
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await cp("public", output, { recursive: true });
await cp("node_modules/cpsat-js/LICENSE", `${output}/cpsat-js-LICENSE.txt`);
await cp("node_modules/cpsat-js/build/portable/cpsat.wasm", `${output}/cpsat.wasm`);
await chmod(`${output}/cpsat.wasm`, 0o644);
await cp("node_modules/yalps/LICENSE", `${output}/yalps-LICENSE.txt`);
await build({
  entryPoints: ["solve-worker.js"],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  outfile: `${output}/solve-worker.js`,
  external: ["node:*"],
  minify: true,
  legalComments: "eof",
});
if (publishToPages) await writeFile(`${output}/.nojekyll`, "");
