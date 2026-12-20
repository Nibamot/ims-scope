/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { cssNames } from "@nibamot/utilities";
import { useId, useMemo, useState } from "react";
import { edgeGeometry, layoutGraph } from "../../../../features/helm-release-map/common/resource-graph";
import { formatDuration } from "./format";
import { serviceMapColumns } from "./service-map";
import styles from "./traffic-map.module.scss";

import type { LayoutOptions, PositionedNode } from "../../../../features/helm-release-map/common/resource-graph";
import type { ServiceMap, ServiceMapEdge, ServiceMapNode, ServiceMapSelection } from "./service-map";

/** Wider gaps than the Helm map's: the arrows carry labels. */
const layoutOptions: LayoutOptions = { nodeWidth: 210, nodeHeight: 56, columnGap: 170, rowGap: 28 };

const { nodeWidth, nodeHeight } = layoutOptions;

export interface TrafficMapProps {
  map: ServiceMap;
  /** Narrows the list to a box's or an arrow's requests. */
  onSelect: (selection: ServiceMapSelection) => void;
}

const nodeLabel = (node: ServiceMapNode) => `${node.kind} ${node.name}`;

const edgeLabel = ({ requests, connections, errors, medianMs }: ServiceMapEdge) =>
  [
    requests || !connections ? `${requests} ${requests === 1 ? "request" : "requests"}` : undefined,
    connections ? `${connections} ${connections === 1 ? "connection" : "connections"}` : undefined,
    errors ? `${errors} failed` : undefined,
    medianMs !== undefined ? formatDuration(medianMs) : undefined,
  ]
    .filter(Boolean)
    .join(" · ");

const edgeHealth = ({ requests, connections, errors }: ServiceMapEdge) =>
  errors === 0 ? undefined : errors * 2 >= requests + connections ? styles.error : styles.warning;

/** Busier arrows are thicker, by the order of magnitude of their requests and connections. */
const edgeWidth = ({ requests, connections }: ServiceMapEdge) =>
  1.5 + Math.min(4, Math.log10(Math.max(1, requests + connections)) * 1.5);

export const TrafficMap = ({ map, onSelect }: TrafficMapProps) => {
  const [hovered, setHovered] = useState<string>();
  const arrow = `traffic-map-arrow-${useId().replace(/:/g, "")}`;
  const layout = useMemo(() => {
    const columns = serviceMapColumns(map);

    return layoutGraph(map, layoutOptions, (node) => columns.get(node.id) ?? 0);
  }, [map]);
  const byId = new Map(layout.nodes.map((node) => [node.id, node as PositionedNode & ServiceMapNode]));
  const near = new Set(
    hovered ? layout.edges.flatMap(({ from, to }) => (from === hovered || to === hovered ? [from, to] : [])) : [],
  );

  if (map.nodes.length === 0) {
    return <div className={styles.empty}>No traffic to draw yet.</div>;
  }

  const selectNode = (node: ServiceMapNode) => onSelect({ node: node.id, label: nodeLabel(node) });
  const selectEdge = (edge: ServiceMapEdge) => {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);

    onSelect({ from: edge.from, to: edge.to, label: `${from?.name ?? edge.from} → ${to?.name ?? edge.to}` });
  };

  return (
    <div className={styles.scroller} data-testid="traffic-map">
      {layout.nodes.length > 0 && (
        <div className={styles.canvas} style={{ width: layout.width, height: layout.height }}>
          <svg className={styles.edges} width={layout.width} height={layout.height}>
            <defs>
              <marker
                id={arrow}
                viewBox="0 0 8 8"
                refX="7"
                refY="4"
                // The same size on thick arrows as on thin ones.
                markerUnits="userSpaceOnUse"
                markerWidth="10"
                markerHeight="10"
                orient="auto"
              >
                <path d="M 0 0 L 8 4 L 0 8 z" className={styles.arrow} />
              </marker>
            </defs>
            {(layout.edges as ServiceMapEdge[]).map((edge) => {
              const source = byId.get(edge.from);
              const target = byId.get(edge.to);

              if (!source || !target) return null;

              const { path } = edgeGeometry(source, target, layoutOptions);
              const touched = hovered === edge.from || hovered === edge.to;

              return (
                <g key={`${edge.from}\n${edge.to}`} onClick={() => selectEdge(edge)} className={styles.edgeGroup}>
                  <title>{`${source.name} → ${target.name}: ${edgeLabel(edge)} (${edge.protocols.join(", ")})`}</title>
                  <path d={path} className={styles.hitArea} />
                  <path
                    d={path}
                    markerEnd={`url(#${arrow})`}
                    style={{ strokeWidth: edgeWidth(edge) }}
                    className={cssNames(styles.edge, edgeHealth(edge), {
                      [styles.active]: hovered !== undefined && touched,
                      [styles.faded]: hovered !== undefined && !touched,
                    })}
                  />
                </g>
              );
            })}
          </svg>

          {(layout.edges as ServiceMapEdge[]).map((edge) => {
            const source = byId.get(edge.from);
            const target = byId.get(edge.to);

            if (!source || !target) return null;

            const { labelX, labelY } = edgeGeometry(source, target, layoutOptions);

            return (
              <button
                type="button"
                key={`${edge.from}\n${edge.to}`}
                className={cssNames(styles.edgeLabel, edgeHealth(edge), {
                  [styles.faded]: hovered !== undefined && hovered !== edge.from && hovered !== edge.to,
                })}
                style={{ left: labelX, top: labelY }}
                onClick={() => selectEdge(edge)}
              >
                {edgeLabel(edge)}
              </button>
            );
          })}

          {layout.nodes.map((positioned) => {
            const node = positioned as PositionedNode & ServiceMapNode;

            return (
              <MapBox
                key={node.id}
                node={node}
                faded={hovered !== undefined && !near.has(node.id)}
                style={{ left: node.x, top: node.y, width: nodeWidth, height: nodeHeight }}
                onHover={(on) => setHovered(on ? node.id : undefined)}
                onClick={() => selectNode(node)}
              />
            );
          })}
        </div>
      )}

      {layout.unlinked.length > 0 && (
        <div className={styles.unlinked}>
          {(layout.unlinked as ServiceMapNode[]).map((node) => (
            <MapBox key={node.id} node={node} style={{ width: nodeWidth }} onClick={() => selectNode(node)} />
          ))}
        </div>
      )}

      <p className={styles.legend}>
        An arrow goes from the caller to what it called, with its requests, connections of other protocols, failures and
        median time. A box with a bar holds a captured pod. Click a box or an arrow to list its traffic.
      </p>
    </div>
  );
};

interface MapBoxProps {
  node: ServiceMapNode;
  faded?: boolean;
  style: React.CSSProperties;
  onHover?: (hovered: boolean) => void;
  onClick: () => void;
}

const MapBox = ({ node, faded, style, onHover, onClick }: MapBoxProps) => {
  const pods = node.pods ?? [];
  const title = [
    `${node.kind} ${node.namespace ? `${node.namespace}/` : ""}${node.name}`,
    node.captured ? "Its traffic was captured" : undefined,
    pods.length > 0 ? `Pods seen: ${pods.map((pod) => pod.name).join(", ")}` : undefined,
    node.toItself ? `${node.toItself} requests to itself` : undefined,
  ]
    .filter(Boolean)
    .join("\n");

  return (
    <button
      type="button"
      className={cssNames(styles.node, { [styles.faded]: faded, [styles.captured]: node.captured })}
      style={style}
      title={title}
      onMouseEnter={() => onHover?.(true)}
      onMouseLeave={() => onHover?.(false)}
      onClick={onClick}
      data-testid={`traffic-map-node-${node.id}`}
    >
      <span className={styles.kind}>
        {node.kind}
        {pods.length > 1 && ` · ${pods.length} pods`}
      </span>
      <span className={styles.name}>{node.name}</span>
      {node.state && (
        <span className={styles.state}>
          {node.health && <span className={cssNames(styles.dot, styles[node.health])} />}
          {node.state}
        </span>
      )}
    </button>
  );
};
