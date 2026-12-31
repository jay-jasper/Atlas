// Hosts 里哪几行写得不对。
const V4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
function isAddress(text: string): boolean {
  const four = V4.exec(text);
  if (four) return four.slice(1).every((part) => Number(part) < 256 && String(Number(part)) === part);
  const six = text.split("%")[0]!;
  const halves = six.split("::");
  if (!six.includes(":") || halves.length > 2) return false;
  const parts = halves.flatMap((half) => (half ? half.split(":") : []));
  const last = parts.at(-1) ?? "";
  const mixed = V4.test(last);
  if (mixed && !isAddress(last)) return false;
  const count = parts.length + (mixed ? 1 : 0);
  return (mixed ? parts.slice(0, -1) : parts).every((part) => /^[\da-f]{1,4}$/i.test(part)) && (halves.length === 2 ? count < 8 : count === 8);
}
/** 从 1 数起。 */
export const wrong = (text: string): number[] =>
  text.split("\n").flatMap((line, n) => {
    const [address, ...names] = line.split("#")[0]!.split(/\s+/).filter(Boolean);
    return address === undefined || (isAddress(address) && names.length > 0 && names.every((name) => /^[\p{L}\p{N}._-]+$/u.test(name))) ? [] : [n + 1];
  });
