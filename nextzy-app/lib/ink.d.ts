export function measure(value: string, weight?: 400 | 600): number;
export function project(value: string, weight: 400 | 600, geometry: {
  left: number; width: number; drop: number; start: number;
  end: number; baseline: number; size: number; flat?: boolean;
}): {path: string; size: number};
export function packPrint(shape: string, name: string, selection: string): {
  title: string; compound: string; amount: string;
} | null;
export function catalogInk(
  shape: "vial" | "water" | "spray" | "bottle" | "jar",
  name: string, strength: string, code?: string
): {
  width: number; height: number; paper: string; logo: string; rear: string;
  divider: string; spec: string; title: string;
};
