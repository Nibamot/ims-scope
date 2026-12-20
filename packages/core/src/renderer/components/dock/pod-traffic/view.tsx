/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Button } from "@nibamot/button";
import { Icon } from "@nibamot/icon";
import { cssNames } from "@nibamot/utilities";
import { withInjectables } from "@ogre-tools/injectable-react";
import { observer } from "mobx-react";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { podSniffPods } from "../../../../common/terminal/pod-sniff";
import { isSensitiveHeader, maxTrafficEntries } from "../../../../common/terminal/pod-traffic";
import subscribeStoresInjectable from "../../../kube-watch-api/subscribe-stores.injectable";
import { SearchInput } from "../../input";
import serviceStoreInjectable from "../../network-services/store.injectable";
import nodeStoreInjectable from "../../nodes/store.injectable";
import { VirtualList } from "../../virtual-list";
import podStoreInjectable from "../../workloads-pods/store.injectable";
import endpointNamesInjectable from "./endpoint-names.injectable";
import { matchesTrafficFilter, parseTrafficFilter } from "./filter";
import {
  formatBodySize,
  formatBytes,
  formatDuration,
  formatEndpoint,
  formatRequest,
  formatResult,
  formatTime,
  formatTitle,
  grpcError,
  isConnection,
  outcomeOf,
  prettyBody,
} from "./format";
import { buildServiceMap, matchesServiceMapSelection } from "./service-map";
import podTrafficStoreInjectable from "./store.injectable";
import styles from "./traffic.module.scss";
import { TrafficMap } from "./traffic-map";

import type { TrafficBody, TrafficEntry, TrafficHeader } from "../../../../common/terminal/pod-traffic";
import type { SubscribeStores } from "../../../kube-watch-api/kube-watch-api";
import type { VirtualListRef } from "../../virtual-list";
import type { DockTab } from "../dock/store";
import type { EndpointNames } from "./endpoint-names.injectable";
import type { ServiceMapSelection } from "./service-map";
import type { PodTrafficSession, PodTrafficStore, PodTrafficTab } from "./store";

export interface PodTrafficDockTabProps {
  tab: DockTab;
}

interface Dependencies {
  store: PodTrafficStore;
  endpointNames: EndpointNames;
  subscribeToNames: () => () => void;
}

const rowHeight = 24;

const NonInjectedPodTrafficDockTab = observer(
  ({ tab, store, endpointNames, subscribeToNames }: PodTrafficDockTabProps & Dependencies) => {
    const trafficTab = tab as PodTrafficTab;
    const session = store.get(tab.id);

    useEffect(() => subscribeToNames(), []);
    // Connecting changes the store, which a render must not do.
    useEffect(() => {
      if (trafficTab.podSniff) {
        store.connect(trafficTab);
      }
    }, [tab.id]);

    if (!trafficTab.podSniff) {
      return <div className={styles.empty}>This tab has no capture: start one from a pod's menu.</div>;
    }

    if (!session) {
      return null;
    }

    return (
      <TrafficView
        session={session}
        names={endpointNames.get()}
        showPods={podSniffPods(trafficTab.podSniff).length > 1}
      />
    );
  },
);

interface TrafficViewProps {
  session: PodTrafficSession;
  names: ReturnType<EndpointNames["get"]>;
  /** The capture covers several pods: show which saw each request. */
  showPods: boolean;
}

const TrafficView = observer(({ session, names, showPods }: TrafficViewProps) => {
  const [filter, setFilter] = useState("");
  const [selectedId, setSelectedId] = useState<number | undefined>();
  const [follow, setFollow] = useState(true);
  const [showLog, setShowLog] = useState(false);
  const [view, setView] = useState<"list" | "map">("list");
  // The part of the map the list is narrowed to.
  const [scope, setScope] = useState<ServiceMapSelection>();
  const list = useRef<VirtualListRef>(null);
  const terms = useMemo(() => parseTrafficFilter(filter), [filter]);
  const describe = (endpoint: TrafficEntry["client"]) => formatEndpoint(endpoint, names);
  // Read so that the list follows every change of the entries.
  const { version } = session;
  const matching = useMemo(
    () => session.entries.filter((entry) => matchesTrafficFilter(entry, terms, describe)),
    [version, terms, names],
  );
  // The map shows what the filter lets through, and finds the requests of a box or an arrow.
  const map = useMemo(
    () => (view === "map" || scope ? buildServiceMap(matching, names) : undefined),
    [matching, names, view, scope !== undefined],
  );
  const entries = useMemo(
    () =>
      scope && map ? matching.filter((entry) => matchesServiceMapSelection(entry, scope, map.nodeIdOf)) : matching,
    [matching, map, scope],
  );
  const selected = entries.find((entry) => entry.id === selectedId);
  const rowHeights = useMemo(() => new Array<number>(entries.length).fill(rowHeight), [entries.length]);

  useEffect(() => {
    if (follow && entries.length > 0) {
      list.current?.scrollToItem(entries.length - 1, "end");
    }
  }, [entries.length, follow]);

  const onScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;

    setFollow(scrollHeight - scrollTop - clientHeight < rowHeight * 2);
  };

  const getRow = (index: number) => {
    const entry = entries[index];

    if (!entry) {
      return null;
    }

    return (
      <div
        key={entry.id}
        className={cssNames(styles.row, styles[outcomeOf(entry)], { [styles.selected]: entry.id === selectedId })}
        onClick={() => setSelectedId(entry.id === selectedId ? undefined : entry.id)}
      >
        <span className={styles.time}>{formatTime(entry.time)}</span>
        {showPods && (
          <span className={styles.pod} title={entry.capturedIn?.join(", ")}>
            {entry.capturedIn?.join(", ")}
          </span>
        )}
        <span className={styles.protocol}>{entry.protocol}</span>
        <span className={styles.endpoint} title={`${entry.client.ip}:${entry.client.port}`}>
          {describe(entry.client)}
        </span>
        <span className={styles.endpoint} title={`${entry.server.ip}:${entry.server.port}`}>
          {describe(entry.server)}
        </span>
        <span className={styles.request} title={formatRequest(entry)}>
          {formatRequest(entry)}
        </span>
        <span className={styles.result} title={formatResult(entry, names)}>
          {formatResult(entry, names)}
          {grpcError(entry) ? ` (grpc-status ${grpcError(entry)})` : ""}
        </span>
        <span className={styles.duration}>{formatDuration(entry.durationMs)}</span>
      </div>
    );
  };

  const running = !session.ended;
  const heldCount = session.heldCount;

  return (
    <div className={styles.traffic}>
      <div className={styles.toolbar}>
        <span
          className={cssNames(styles.state, {
            [styles.running]: running && !session.paused,
            [styles.paused]: session.paused,
          })}
        >
          {session.status || (running ? "Capturing" : "Capture ended")}
          {session.paused && ", list paused"}
        </span>
        {running && <Button plain label="Stop" onClick={() => session.stop()} />}
        <SearchInput
          className={styles.filter}
          autoFocus={false}
          bindGlobalFocusHotkey={false}
          placeholder="Filter, e.g. status>=500 path~/api dst=orders"
          value={filter}
          onChange={setFilter}
          onClear={() => setFilter("")}
        />
        <span className={styles.count}>
          {entries.length === session.size ? `${session.size}` : `${entries.length} of ${session.size}`}
          {session.dropped > 0 && ` (oldest ${session.dropped} dropped, ${maxTrafficEntries} kept)`}
        </span>
        <Icon
          material={view === "map" ? "view_list" : "hub"}
          tooltip={view === "map" ? "Show the list" : "Show who talks to whom"}
          active={view === "map"}
          onClick={() => setView(view === "map" ? "list" : "map")}
        />
        <Icon
          material={session.paused ? "play_arrow" : "pause"}
          tooltip={session.paused ? "Resume the list" : "Pause the list"}
          active={session.paused}
          onClick={() => session.setPaused(!session.paused)}
        />
        <Icon
          material="delete_sweep"
          tooltip="Clear"
          onClick={() => {
            session.clearLocally();
            session.send("clear");
            setSelectedId(undefined);
          }}
        />
        <Icon material="save" tooltip="Save the packets as .pcap" onClick={() => session.send("save-pcap")} />
        <Icon
          material="open_in_new"
          tooltip="Open the packets in Wireshark"
          onClick={() => session.send("open-in-wireshark")}
        />
        <Icon
          material="notes"
          tooltip={showLog ? "Hide the capture's messages" : "Show the capture's messages"}
          active={showLog}
          onClick={() => setShowLog(!showLog)}
        />
      </div>
      {session.paused && (
        <div className={styles.pausedBar} role="status">
          <span>
            {"The list is paused. "}
            {heldCount === 0
              ? "New requests are held until you resume."
              : `${heldCount} new ${heldCount === 1 ? "request is" : "requests are"} held until you resume.`}
          </span>
          <Button plain label="Resume" onClick={() => session.setPaused(false)} />
        </div>
      )}
      {scope && view === "list" && (
        <div className={styles.scopeBar}>
          <span>
            Only the requests of <b>{scope.label}</b>
          </span>
          <Button plain label="Back to the map" onClick={() => setView("map")} />
          <Button plain label="Show all" onClick={() => setScope(undefined)} />
        </div>
      )}
      {view === "map" && map ? (
        <TrafficMap
          map={map}
          onSelect={(selection) => {
            setScope(selection);
            setSelectedId(undefined);
            setView("list");
          }}
        />
      ) : (
        <div className={styles.body}>
          <div className={styles.list}>
            <div className={cssNames(styles.row, styles.header)}>
              <span className={styles.time}>Time</span>
              {showPods && <span className={styles.pod}>Pod</span>}
              <span className={styles.protocol}>Protocol</span>
              <span className={styles.endpoint}>Source</span>
              <span className={styles.endpoint}>Destination</span>
              <span className={styles.request}>Request</span>
              <span className={styles.result}>Result</span>
              <span className={styles.duration}>Duration</span>
            </div>
            {entries.length === 0 ? (
              <div className={styles.empty}>
                {session.size > 0
                  ? "Nothing matches the filter."
                  : session.paused
                    ? "The list is paused."
                    : running
                      ? "Waiting for traffic ..."
                      : "No traffic was captured."}
              </div>
            ) : (
              <VirtualList
                ref={list}
                className={styles.rows}
                items={entries.map((entry) => String(entry.id))}
                rowHeights={rowHeights}
                getRow={getRow}
                onScroll={onScroll}
              />
            )}
          </div>
          {selected && <EntryDetails entry={selected} describe={describe} close={() => setSelectedId(undefined)} />}
        </div>
      )}
      {showLog && (
        <div className={styles.log}>
          {session.log.map((line, index) => (
            <div key={index}>{line}</div>
          ))}
        </div>
      )}
    </div>
  );
});

interface EntryDetailsProps {
  entry: TrafficEntry;
  describe: (endpoint: TrafficEntry["client"]) => string;
  close: () => void;
}

const EntryDetails = ({ entry, describe, close }: EntryDetailsProps) => {
  const [revealed, setRevealed] = useState(false);
  const hasSecrets = [...(entry.requestHeaders ?? []), ...(entry.responseHeaders ?? [])].some(([name]) =>
    isSensitiveHeader(name),
  );

  return (
    <div className={styles.details}>
      <div className={styles.detailsHeader}>
        <b className={styles.detailsTitle}>{formatTitle(entry)}</b>
        {hasSecrets && (
          <Button
            plain
            label={revealed ? "Hide credentials" : "Show credentials"}
            onClick={() => setRevealed(!revealed)}
          />
        )}
        <Icon material="close" tooltip="Close" onClick={close} />
      </div>
      <dl className={styles.facts}>
        <dt>Protocol</dt>
        <dd>{entry.protocol}</dd>
        <dt>From</dt>
        <dd>
          {describe(entry.client)} ({entry.client.ip}:{entry.client.port})
        </dd>
        <dt>To</dt>
        <dd>
          {describe(entry.server)} ({entry.server.ip}:{entry.server.port})
        </dd>
        <dt>At</dt>
        <dd>{new Date(entry.time).toLocaleString()}</dd>
        {entry.capturedIn && entry.capturedIn.length > 1 && (
          <>
            <dt>Seen in</dt>
            <dd>{entry.capturedIn.join(", ")}</dd>
          </>
        )}
        {entry.host && (
          <>
            <dt>Host</dt>
            <dd>{entry.host}</dd>
          </>
        )}
        {formatResult(entry) && (
          <>
            <dt>Result</dt>
            <dd>{formatResult(entry)}</dd>
          </>
        )}
        {entry.durationMs !== undefined && (
          <>
            <dt>{isConnection(entry) ? "Seen for" : "Took"}</dt>
            <dd>{formatDuration(entry.durationMs)}</dd>
          </>
        )}
        {isConnection(entry) && (
          <>
            <dt>Sent</dt>
            <dd>{formatBytes(entry.bytesSent ?? 0)}</dd>
            <dt>Sent back</dt>
            <dd>{formatBytes(entry.bytesReceived ?? 0)}</dd>
          </>
        )}
      </dl>
      {isConnection(entry) && (
        <p className={styles.note}>
          Its protocol is not one the app reads, so only how much went each way is shown, counted from when the capture
          began. Open the packets in Wireshark to see what it carried.
        </p>
      )}
      {entry.connectionState === "no answer" && (
        <p className={styles.note}>
          The client asked again for the connection and had no answer: the server may not exist, or a network policy may
          drop the packets.
        </p>
      )}
      {entry.connectionState === "refused" && (
        <p className={styles.note}>Nothing listens on that port, or a network policy rejected the connection.</p>
      )}
      {entry.reportedBy !== undefined && (
        <p className={styles.note}>
          An ICMP error about a packet from {describe(entry.client)} to {describe(entry.server)}, sent by{" "}
          {describe({ ip: entry.reportedBy, port: 0 }).replace(/:0$/, "")}.
        </p>
      )}
      {entry.protocol === "TLS" && (
        <p className={styles.note}>
          The connection is encrypted: only the server name the client asked for can be read. Pods with a mesh sidecar
          send their plain traffic over the loopback interface: capture on "lo" to see it.
        </p>
      )}
      <Headers title="Request headers" headers={entry.requestHeaders} revealed={revealed} />
      <Body title="Request body" body={entry.requestBody} headers={entry.requestHeaders} />
      <Headers title="Response headers" headers={entry.responseHeaders} revealed={revealed} />
      <Body title="Response body" body={entry.responseBody} headers={entry.responseHeaders} />
    </div>
  );
};

const Headers = ({ title, headers, revealed }: { title: string; headers?: TrafficHeader[]; revealed: boolean }) => {
  if (!headers?.length) {
    return null;
  }

  return (
    <section>
      <h6 className={styles.sectionTitle}>{title}</h6>
      <table className={styles.headers}>
        <tbody>
          {headers.map(([name, value], index) => (
            <tr key={index}>
              <td>{name}</td>
              <td>{isSensitiveHeader(name) && !revealed ? "••••••••" : value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
};

const Body = ({ title, body, headers }: { title: string; body?: TrafficBody; headers?: TrafficHeader[] }) => {
  if (!body || body.size === 0) {
    return null;
  }

  return (
    <section>
      <h6 className={styles.sectionTitle}>
        {title} ({formatBodySize(body)})
      </h6>
      {body.partial && (
        <p className={styles.note}>
          Not all of it was seen: the stream is still sending it, or some of its packets could not be read.
        </p>
      )}
      {body.grpcMessages !== undefined && (
        <p className={styles.note}>
          gRPC messages, read without their .proto files: fields are shown by number, as protoc --decode_raw does.
        </p>
      )}
      {body.compressedWith ? (
        <p className={styles.note}>
          Compressed with {body.compressedWith}, which is not unpacked here: open the packets in Wireshark to see it.
        </p>
      ) : body.binary ? (
        <p className={styles.note}>Binary content: open the packets in Wireshark to see it.</p>
      ) : (
        <pre className={styles.bodyText}>
          {body.grpcMessages === undefined ? prettyBody(body.text ?? "", headers) : body.text}
        </pre>
      )}
    </section>
  );
};

export const PodTrafficDockTab = withInjectables<Dependencies, PodTrafficDockTabProps>(NonInjectedPodTrafficDockTab, {
  getProps: (di, props) => {
    const subscribeStores: SubscribeStores = di.inject(subscribeStoresInjectable);
    const stores = [di.inject(podStoreInjectable), di.inject(serviceStoreInjectable), di.inject(nodeStoreInjectable)];

    return {
      ...props,
      store: di.inject(podTrafficStoreInjectable),
      endpointNames: di.inject(endpointNamesInjectable),
      // Names for addresses come from these: keep them loaded while the tab shows.
      subscribeToNames: () => subscribeStores(stores),
    };
  },
});
