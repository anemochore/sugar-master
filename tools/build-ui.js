const root = new URL("../", import.meta.url);
const read = (file) => Deno.readTextFile(new URL(file, root));
const encoder = new TextDecoder();
async function bundle(file) {
  const result = await new Deno.Command(Deno.execPath(), {
    cwd: root,
    args: [
      "bundle",
      "--no-config",
      "--no-lock",
      "--no-npm",
      "--no-remote",
      "--platform",
      "browser",
      "--format",
      "iife",
      file,
    ],
    stdout: "piped",
    stderr: "piped",
  }).output();
  if (!result.success) throw new Error(encoder.decode(result.stderr));
  return encoder.decode(result.stdout);
}
function safeScript(value) {
  return value.replace(/<\/script/gi, "<\\/script");
}
const [template, style, ems, bh] = await Promise.all([
  read("src/ui/index.html"),
  read("src/ui/styles.css"),
  read("vendor/EMS-LICENSE"),
  read("vendor/BOUNCE-HOUSE-LICENSE"),
]);
const app = await bundle("src/ui/app.js");
const worker = await bundle("src/ui/engine-bridge.js");
const cssTag = '<link rel="stylesheet" href="./styles.css">';
const scriptTag = '<script type="module" src="./app.js"></script>';
if (
  !template.includes(cssTag) || !template.includes(scriptTag) ||
  !template.includes("<!-- BUNDLE_LICENSES -->")
) {
  throw new Error(
    "Static template is missing the development entry points or license marker",
  );
}
const html = template
  .replace(cssTag, () => "<style>\n" + style + "\n</style>")
  .replace(
    "<!-- BUNDLE_LICENSES -->",
    () => "<!--\nEMS\n" + ems + "\nBounce House\n" + bh + "\n-->",
  )
  .replace(scriptTag, () =>
    "<script>\nglobalThis.SUGAR_WORKER_SOURCE = " +
    JSON.stringify(worker).replaceAll("<", "\\u003c") + ";\n" +
    safeScript(app) + "\n</script>");
if (Deno.args.includes("--check")) {
  if (await read("index.html") !== html) {
    throw new Error("index.html does not match its source");
  }
  console.log("index.html verified");
} else {
  await Deno.writeTextFile(new URL("index.html", root), html);
  console.log("Standalone index.html generated");
}
