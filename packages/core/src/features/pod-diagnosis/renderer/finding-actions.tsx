/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Button } from "@nibamot/button";
import { withInjectables } from "@ogre-tools/injectable-react";
import { LinkToNode, LinkToPersistentVolumeClaim } from "../../../renderer/components/kube-object-link";
import { debugUnavailableReason } from "../../debug-containers/common/debug-container";
import debugContainerDialogStateInjectable from "../../debug-containers/renderer/dialog-state.injectable";
import openContainerLogsInjectable from "./open-container-logs.injectable";
import styles from "./pod-diagnosis.module.scss";

import type { Pod } from "@nibamot/kube-object";

import type { DebugContainerDialogState } from "../../debug-containers/renderer/dialog-state";
import type { Finding, FindingKind } from "../common/diagnose-pod";
import type { OpenContainerLogs } from "./open-container-logs.injectable";

export interface FindingActionsProps {
  pod: Pod;
  finding: Finding;
  /** The pod is gone from the cluster, so it has no logs to open and no container to debug */
  deleted?: boolean;
}

interface Dependencies {
  openContainerLogs: OpenContainerLogs;
  debugDialog: DebugContainerDialogState;
}

// The container ran, so it has logs, and a debug container can join it
const ranKinds = new Set<FindingKind>([
  "crash-loop",
  "oom-killed",
  "exited",
  "recent-restarts",
  "probe-failure",
  "not-ready",
]);
// Where a volume is the likely culprit: a mount failure, or a claim that keeps the pod unscheduled
const claimKinds = new Set<FindingKind>(["mount-failure", "unschedulable"]);
// Where the node is the likely culprit
const nodeKinds = new Set<FindingKind>(["evicted", "stuck-terminating"]);

const NonInjectedFindingActions = ({
  pod,
  finding,
  deleted = false,
  openContainerLogs,
  debugDialog,
}: FindingActionsProps & Dependencies) => {
  const container = !deleted && ranKinds.has(finding.kind) ? finding.container : undefined;
  const claims = claimKinds.has(finding.kind) ? claimNames(pod) : [];
  const nodeName = nodeKinds.has(finding.kind) ? pod.spec?.nodeName : undefined;
  // Only a regular container can be the target of a debug container
  const debugTarget = container && !finding.initContainer ? container : undefined;
  const debugReason = debugTarget ? debugUnavailableReason(pod) : undefined;

  if (!container && claims.length === 0 && !nodeName) {
    return null;
  }

  return (
    <div className={styles.actions}>
      {container && (
        <Button
          outlined
          label="Open logs"
          onClick={() => openContainerLogs(pod, container, finding.crashLogs === "previous")}
          data-testid="pod-diagnosis-open-logs"
        />
      )}
      {debugTarget && (
        <Button
          outlined
          label="Debug..."
          disabled={Boolean(debugReason)}
          tooltip={debugReason}
          onClick={() => {
            debugDialog.open(pod);
            debugDialog.set("target", debugTarget);
          }}
          data-testid="pod-diagnosis-debug"
        />
      )}
      {claims.length > 0 && (
        <span className={styles.links}>
          {claims.length === 1 ? "Claim" : "Claims"}:{" "}
          {claims.map((name, index) => (
            <span key={name}>
              {index > 0 && ", "}
              <LinkToPersistentVolumeClaim name={name} namespace={pod.getNs()} />
            </span>
          ))}
        </span>
      )}
      {nodeName && (
        <span className={styles.links}>
          Node: <LinkToNode name={nodeName} />
        </span>
      )}
    </div>
  );
};

function claimNames(pod: Pod): string[] {
  return [
    ...new Set(
      (pod.spec?.volumes ?? []).flatMap((volume) =>
        volume.persistentVolumeClaim?.claimName ? [volume.persistentVolumeClaim.claimName] : [],
      ),
    ),
  ];
}

export const FindingActions = withInjectables<Dependencies, FindingActionsProps>(NonInjectedFindingActions, {
  getProps: (di, props) => ({
    ...props,
    openContainerLogs: di.inject(openContainerLogsInjectable),
    debugDialog: di.inject(debugContainerDialogStateInjectable),
  }),
});
