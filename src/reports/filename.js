const suffix = { before: ".analysis", master: ".result", after: ".output" };

export function exportName(input, kind, extension, index = 1) {
  const stem = input.replace(/\.(?:wav|flac|wv)$/i, "");
  const report = extension === "wav" ? "" : suffix[kind];
  const sequence = index > 1 ? "." + index : "";
  return stem + ".sugar-master" + report + sequence + "." + extension;
}
