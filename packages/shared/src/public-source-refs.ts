const sourceRef = String.raw`(?:\\?\[|【|&#0*91;|&#x0*5b;|&lbrack;)\s*(?:dna|kb)\s*:\s*[\p{L}\p{N}_.:/#-]+\s*(?:\\?\]|】|&#0*93;|&#x0*5d;|&rbrack;)`;
const sourceMarker = new RegExp(
  `([ \\t]*)(?:\\([ \\t]*${sourceRef}[ \\t]*\\)|${"`"}${sourceRef}${"`"}|\\*\\*${sourceRef}\\*\\*|${sourceRef})`,
  "giu",
);

/** Remove internal source markers from public copy while preserving prose and Markdown links. */
export function stripPublicSourceRefs(text: string): string {
  return text.replace(sourceMarker, (marker, spacing: string, offset: number) => {
    const end = offset + marker.length;
    if (/^\[.*\]$/s.test(marker.trim()) && /^\(https?:\/\//i.test(text.slice(end))) return `${spacing}[Nguồn tham khảo]`;
    const left = text[offset - 1];
    const right = text[end];
    return left && right && !/\s|[[(>]/u.test(left) && !/[\s,.;:!?…\])<]/u.test(right) ? " " : "";
  });
}
