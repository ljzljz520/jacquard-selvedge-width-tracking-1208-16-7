export const DECI = 0.1;
export function mm(tenths: number): string {
  return (tenths * DECI).toFixed(1);
}
export function fmtInt(n: number): string {
  return n.toLocaleString('en-US');
}
export function zoneLabel(zone: string): string {
  switch (zone) {
    case 'net':
      return '净幅';
    case 'left-waste':
      return '左废边';
    case 'right-waste':
      return '右废边';
    default:
      return '床外';
  }
}
export function stitchColor(v: number): string {
  switch (v) {
    case 1:
      return '#2f81f7';
    case 2:
      return '#d29922';
    case 3:
      return '#8b949e';
    default:
      return 'transparent';
  }
}
