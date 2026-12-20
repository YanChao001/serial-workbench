// Host 已用 semver 校验两端版本。与 NodePackageVersion::is_upgrade_from 一样忽略构建元数据。
function parts(version: string) {
  const [core, pre] = version.split("+", 1)[0]!.split(/-(.*)/, 2);
  return { core: core!.split("."), pre: pre?.split(".") };
}

function compareIdentifiers(left: string[], right: string[]) {
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const a = left[i]!;
    const b = right[i]!;
    if (a === b) continue;
    const numericA = /^\d+$/.test(a);
    const numericB = /^\d+$/.test(b);
    if (numericA !== numericB) return numericA ? -1 : 1;
    // 数字标识符没有前导零，按位数和 ASCII 比较可保持大整数精度。
    if (numericA && a.length !== b.length) return a.length - b.length;
    return a < b ? -1 : 1;
  }
  return left.length - right.length;
}

export function compareMarketVersions(candidate: string, installed: string) {
  const a = parts(candidate);
  const b = parts(installed);
  const order = compareIdentifiers(a.core, b.core);
  if (order) return order;
  if (!a.pre) return b.pre ? 1 : 0;
  if (!b.pre) return -1;
  return compareIdentifiers(a.pre, b.pre);
}
