import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const clientDir = here;
const srcEntry = resolve(clientDir, "src/main.tsx");
const outdir = resolve(clientDir, "dist");
const assetsDir = resolve(outdir, "assets");
rmSync(outdir, { recursive: true, force: true });

const result = await Bun.build({
  entrypoints: [srcEntry],
  outdir,
  target: "browser",
  format: "esm",
  splitting: false,
  minify: true,
  sourcemap: "none",
  define: { "process.env.NODE_ENV": '"production"' },
  naming: {
    entry: "assets/[name]-[hash].[ext]",
    chunk: "assets/[name]-[hash].[ext]",
    asset: "assets/[name]-[hash].[ext]",
  },
});

if (!result.success) {
  console.error(result.logs);
  process.exit(1);
}

const assetNames = readdirSync(assetsDir);
const js = assetNames.find((f) => (f.startsWith("main-") || f.startsWith("index-")) && f.endsWith(".js"));
const css = assetNames.find((f) => (f.startsWith("main-") || f.startsWith("index-")) && f.endsWith(".css"));
if (!js || !css) {
  console.error("Could not find built JS/CSS in", assetsDir);
  process.exit(1);
}

const htmlTpl = readFileSync(resolve(clientDir, "index.html"), "utf8");
const themeBoot = `<script>
    (function () {
      var k = "allrack-console-theme";
      var t = localStorage.getItem(k);
      if (t !== "light" && t !== "dark") t = "dark";
      document.documentElement.dataset.theme = t;
      document.documentElement.setAttribute("data-hatch-host-theme", t === "light" ? "light" : "dark");
      document.documentElement.setAttribute("data-hatch-color-scheme", t === "light" ? "light" : "dark");
    })();
  </script>`;

let html = htmlTpl
  .replace('<script src="./src/main.tsx" type="module"></script>', "")
  .replace("</head>", `${themeBoot}\n  <link rel="stylesheet" crossorigin href="./assets/${css}">\n  <script type="module" crossorigin src="./assets/${js}"></script></head>`);

writeFileSync(resolve(outdir, "index.html"), html);
console.log(`Built client → ${outdir} (${js}, ${css})`);