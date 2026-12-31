/**
 * MarkerClusterGroup's `clusterIcons` (a list of `ClusterIcon(minCount, icon)`):
 * which icon a cluster of `count` markers gets. What the params hold is data;
 * the integrations turn the chosen spec into js-sdk-core's icon, so this file
 * does not import the SDK.
 */

/** A marker icon as data: `ImageIcon(imageUrl, options)` or `DefaultMarkerIcon(options)`. */
export type ClusterIconSpec =
  | { kind: 'ImageIcon'; imageUrl: string; options: Record<string, unknown> }
  | { kind: 'DefaultMarkerIcon'; options: Record<string, unknown> };

/** One step of `clusterIcons`, as the params hold it (sorted by `minCount`). */
export interface ClusterIconStep {
  minCount: number;
  icon: ClusterIconSpec;
}

/**
 * The icon spec of a cluster of `count` markers: the step with the largest
 * `minCount` that is not more than `count`, with the count as its label (a
 * `label` the block wrote stays: `label = ""` shows no count). Null below every
 * step (the SDK's default icon is drawn).
 */
export function clusterIconSpec(steps: readonly ClusterIconStep[], count: number): ClusterIconSpec | null {
  let chosen: ClusterIconStep | null = null;
  for (const step of steps) {
    if (step.minCount <= count && (!chosen || step.minCount >= chosen.minCount)) chosen = step;
  }
  if (!chosen) return null;
  const options = { ...chosen.icon.options, label: chosen.icon.options.label ?? String(count) };
  return { ...chosen.icon, options };
}

/**
 * MarkerClusterGroup's `clusterIconProvider` for `clusterIcons`: one icon per
 * count, made once (an image icon is loaded once, and the clusters of the same
 * count share it).
 */
export function clusterIconProviderOf<I>(
  steps: readonly ClusterIconStep[],
  make: (spec: ClusterIconSpec) => I,
  fallback: (count: number) => I,
): (count: number) => I {
  const made = new Map<number, I>();
  return (count) => {
    let icon = made.get(count);
    if (icon === undefined) {
      const spec = clusterIconSpec(steps, count);
      icon = spec ? make(spec) : fallback(count);
      made.set(count, icon);
    }
    return icon;
  };
}
