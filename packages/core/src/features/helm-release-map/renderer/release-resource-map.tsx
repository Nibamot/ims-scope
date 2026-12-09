/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Icon } from "@nibamot/icon";
import { Link } from "@nibamot/routing";
import { cssNames } from "@nibamot/utilities";
import { withInjectables } from "@ogre-tools/injectable-react";
import { useEffect, useId, useMemo, useState } from "react";
import { Dialog } from "../../../renderer/components/dialog";
import getResourceDetailsUrlInjectable from "../../../renderer/components/helm-releases/release-details/release-details-model/get-resource-details-url.injectable";
import { SubTitle } from "../../../renderer/components/layout/sub-title";
import { buildResourceGraph, defaultLayoutOptions, layoutGraph } from "../common/resource-graph";
import loadLiveReleaseInjectable from "./load-live-release.injectable";
import styles from "./release-resource-map.module.scss";

import type { GetResourceDetailsUrl } from "../../../renderer/components/helm-releases/release-details/release-details-model/get-resource-details-url.injectable";
import type { GraphLayout, MapNode, MapResource, PositionedNode } from "../common/resource-graph";
import type { LiveRelease, LoadLiveRelease } from "./load-live-release.injectable";

export interface ReleaseResourceMapProps {
  /** The objects of the release's manifest. */
  resources: MapResource[];
  /** The namespace the release is installed in, which a manifest usually leaves out. */
  namespace: string;
  /** The name of the release, for the title of the expanded map. */
  release: string;
}

interface Dependencies {
  loadLiveRelease: LoadLiveRelease;
  getResourceDetailsUrl: GetResourceDetailsUrl;
}

type LiveState = { status: "loading" } | { status: "loaded"; live: LiveRelease } | { status: "failed"; error: string };

const { nodeWidth, nodeHeight } = defaultLayoutOptions;

const NonInjectedReleaseResourceMap = ({
  resources,
  namespace,
  release,
  loadLiveRelease,
  getResourceDetailsUrl,
}: Dependencies & ReleaseResourceMapProps) => {
  const [live, setLive] = useState<LiveState>({ status: "loading" });
  const [reload, setReload] = useState(0);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let current = true;

    setLive((previous) => (previous.status === "loaded" ? previous : { status: "loading" }));
    loadLiveRelease(resources, namespace).then(
      (loaded) => current && setLive({ status: "loaded", live: loaded }),
      (error) => current && setLive({ status: "failed", error: String(error?.message ?? error) }),
    );

    return () => {
      current = false;
    };
  }, [resources, namespace, reload, loadLiveRelease]);

  const layout = useMemo(() => {
    if (live.status === "loaded") {
      return layoutGraph(buildResourceGraph(live.live.resources, live.live.podsByWorkload));
    }

    // Until the cluster answers, the manifest, placed in the release's namespace where it names none.
    const placed = resources.map((resource) => ({
      ...resource,
      metadata: { ...resource.metadata, namespace: resource.metadata.namespace ?? namespace },
    }));

    return layoutGraph(buildResourceGraph(placed));
  }, [resources, namespace, live]);

  const failures = live.status === "loaded" ? live.live.failures : [];

  const detailsUrl: DetailsUrl = ({ kind, apiVersion, namespace, name }) =>
    getResourceDetailsUrl(kind, apiVersion, namespace, name);

  return (
    <div className={styles.map} data-testid="helm-release-resource-map">
      <div className={styles.status}>
        {live.status === "loading" && <span>Reading the resources from the cluster...</span>}
        {live.status === "failed" && (
          <span className={styles.failure}>Could not read the resources from the cluster: {live.error}</span>
        )}
        <Icon
          small
          material="refresh"
          tooltip="Refresh"
          onClick={() => setReload((count) => count + 1)}
          data-testid="helm-release-resource-map-refresh"
        />
        <Icon
          small
          material="open_in_full"
          tooltip="Expand"
          onClick={() => setExpanded(true)}
          data-testid="helm-release-resource-map-expand"
        />
      </div>

      <ReadFailures failures={failures} />
      <MapView layout={layout} detailsUrl={detailsUrl} />

      <Dialog isOpen={expanded} close={() => setExpanded(false)} data-testid="helm-release-resource-map-dialog">
        <div className={styles.dialogContent}>
          <div className={styles.status}>
            <h5 className={styles.dialogTitle}>Resources of {release}</h5>
            <Icon material="close" tooltip="Close" onClick={() => setExpanded(false)} />
          </div>
          <ReadFailures failures={failures} />
          {expanded && <MapView layout={layout} detailsUrl={detailsUrl} expanded onOpen={() => setExpanded(false)} />}
        </div>
      </Dialog>
    </div>
  );
};

/** Says that the map is incomplete, with the reasons on demand. */
const ReadFailures = ({ failures }: { failures: string[] }) =>
  failures.length > 0 ? (
    <details className={styles.incomplete} data-testid="helm-release-resource-map-failures">
      <summary>
        The map is incomplete: {failures.length} {failures.length === 1 ? "request" : "requests"} to the cluster failed.
        Some states or pods may be missing.
      </summary>
      <ul>
        {failures.map((failure) => (
          <li key={failure}>{failure}</li>
        ))}
      </ul>
    </details>
  ) : null;

interface MapViewProps {
  layout: GraphLayout;
  detailsUrl: DetailsUrl;
  /** Whether the map fills a dialog rather than the drawer. */
  expanded?: boolean;
  /** Called when a node is clicked to open its resource. */
  onOpen?: () => void;
}

const MapView = ({ layout, detailsUrl, expanded, onOpen }: MapViewProps) => {
  const [hovered, setHovered] = useState<string>();
  const arrow = `helm-release-map-arrow-${useId().replace(/:/g, "")}`;
  const byId = new Map(layout.nodes.map((node) => [node.id, node]));
  const near = new Set(
    hovered ? layout.edges.flatMap(({ from, to }) => (from === hovered || to === hovered ? [from, to] : [])) : [],
  );

  return (
    <>
      {layout.nodes.length > 0 && (
        <div className={cssNames(styles.scroller, { [styles.expanded]: expanded })}>
          <div className={styles.canvas} style={{ width: layout.width, height: layout.height }}>
            <svg className={styles.edges} width={layout.width} height={layout.height} aria-hidden="true">
              <defs>
                <marker id={arrow} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                  <path d="M 0 0 L 8 4 L 0 8 z" className={styles.arrow} />
                </marker>
              </defs>
              {layout.edges.map(({ from, to }) => {
                const source = byId.get(from);
                const target = byId.get(to);

                if (!source || !target) return null;

                return (
                  <path
                    key={`${from}\n${to}`}
                    d={edgePath(source, target)}
                    markerEnd={`url(#${arrow})`}
                    className={cssNames(styles.edge, {
                      [styles.active]: hovered !== undefined && (from === hovered || to === hovered),
                      [styles.faded]: hovered !== undefined && from !== hovered && to !== hovered,
                    })}
                  />
                );
              })}
            </svg>

            {layout.nodes.map((node) => (
              <MapNodeBox
                key={node.id}
                node={node}
                detailsUrl={detailsUrl}
                faded={hovered !== undefined && !near.has(node.id)}
                style={{ left: node.x, top: node.y, width: nodeWidth, height: nodeHeight }}
                onHover={(on) => setHovered(on ? node.id : undefined)}
                onOpen={onOpen}
              />
            ))}
          </div>
        </div>
      )}

      {[...layout.nodes, ...layout.unlinked].some((node) => node.createdBy) && (
        <p className={styles.legend} data-testid="helm-release-resource-map-created-legend">
          A dashed box is not part of the chart: an object of the release created it in the cluster, as an operator does
          for its custom resources.
        </p>
      )}

      {layout.unlinked.length > 0 && (
        <>
          <SubTitle title="Not linked to other resources" />
          <div className={styles.unlinked}>
            {layout.unlinked.map((node) => (
              <MapNodeBox
                key={node.id}
                node={node}
                detailsUrl={detailsUrl}
                style={{ width: nodeWidth }}
                onOpen={onOpen}
              />
            ))}
          </div>
        </>
      )}
    </>
  );
};

type DetailsUrl = (target: Pick<MapNode, "kind" | "apiVersion" | "namespace" | "name">) => string;

/** The pods of a workload get a square each up to this many; the rest are counted. */
const maxPodSquares = 8;

interface MapNodeBoxProps {
  node: MapNode;
  detailsUrl: DetailsUrl;
  faded?: boolean;
  style: React.CSSProperties;
  onHover?: (hovered: boolean) => void;
  onOpen?: () => void;
}

/** A resource: a link to its details over the whole box, and for a workload, a link to each of its pods. */
const MapNodeBox = ({ node, detailsUrl, faded, style, onHover, onOpen }: MapNodeBoxProps) => {
  const url = detailsUrl(node);
  const pods = node.pods ?? [];
  const label =
    `${node.kind} ${node.namespace ? `${node.namespace}/` : ""}${node.name}` +
    (node.createdBy ? `\nCreated by ${node.createdBy}, not part of the chart` : "");

  return (
    <div
      className={cssNames(styles.node, { [styles.faded]: faded, [styles.created]: !!node.createdBy })}
      style={style}
      onMouseEnter={() => onHover?.(true)}
      onMouseLeave={() => onHover?.(false)}
      data-testid={`helm-release-map-node-${node.id}`}
    >
      <span className={styles.kind}>{node.kind}</span>
      {url ? (
        <Link to={url} onClick={onOpen} className={styles.name} title={label}>
          {node.name}
        </Link>
      ) : (
        <span className={styles.name} title={label}>
          {node.name}
        </span>
      )}
      {(node.state || pods.length > 0) && (
        <span className={styles.state}>
          {node.health && <span className={cssNames(styles.dot, styles[node.health])} />}
          {node.state}
          {pods.length > 0 && (
            <span className={styles.pods}>
              {pods.slice(0, maxPodSquares).map((pod) => (
                <Link
                  key={pod.name}
                  to={detailsUrl({ kind: "Pod", apiVersion: "v1", namespace: pod.namespace, name: pod.name })}
                  onClick={onOpen}
                  className={cssNames(styles.pod, pod.health && styles[pod.health])}
                  title={`Pod ${pod.name}${pod.state ? ` (${pod.state})` : ""}`}
                  aria-label={`Pod ${pod.name}`}
                  data-testid={`helm-release-map-pod-${pod.namespace}/${pod.name}`}
                />
              ))}
              {pods.length > maxPodSquares && <span>+{pods.length - maxPodSquares}</span>}
            </span>
          )}
        </span>
      )}
    </div>
  );
};

/** A curve from the right edge of `source` to the left edge of `target`, or the other way when it runs backwards. */
function edgePath(source: PositionedNode, target: PositionedNode) {
  const forward = source.x <= target.x;
  const startX = forward ? source.x + nodeWidth : source.x;
  const endX = forward ? target.x : target.x + nodeWidth;
  const startY = source.y + nodeHeight / 2;
  const endY = target.y + nodeHeight / 2;
  const bend = Math.max(24, Math.abs(endX - startX) / 2) * (forward ? 1 : -1);

  if (forward && endX - startX > defaultLayoutOptions.columnGap * 1.5) {
    // It skips a column: down into the gap below the lower of the two rows right after the source, along it,
    // and up right before the target, rather than through the boxes of the columns it passes.
    const lane = Math.max(startY, endY) + nodeHeight / 2 + defaultLayoutOptions.rowGap / 2;
    const turn = defaultLayoutOptions.columnGap / 2;

    return (
      `M ${startX} ${startY} C ${startX + turn} ${startY}, ${startX} ${lane}, ${startX + turn} ${lane} ` +
      `L ${endX - turn} ${lane} C ${endX} ${lane}, ${endX - turn} ${endY}, ${endX} ${endY}`
    );
  }

  if (source.x === target.x) {
    // Neighbours in one column: loop out to the right.
    const out = source.x + nodeWidth;

    return `M ${out} ${startY} C ${out + 32} ${startY}, ${out + 32} ${endY}, ${out} ${endY}`;
  }

  return `M ${startX} ${startY} C ${startX + bend} ${startY}, ${endX - bend} ${endY}, ${endX} ${endY}`;
}

export const ReleaseResourceMap = withInjectables<Dependencies, ReleaseResourceMapProps>(
  NonInjectedReleaseResourceMap,
  {
    getProps: (di, props) => ({
      ...props,
      loadLiveRelease: di.inject(loadLiveReleaseInjectable),
      getResourceDetailsUrl: di.inject(getResourceDetailsUrlInjectable),
    }),
  },
);
