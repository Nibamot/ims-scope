/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Spinner } from "@nibamot/spinner";
import { withInjectables } from "@ogre-tools/injectable-react";
import { useEffect, useRef, useState } from "react";
import loadPreviousLogsInjectable, { previousLogsTailLines } from "./load-previous-logs.injectable";
import styles from "./pod-diagnosis.module.scss";

import type { Pod } from "@nibamot/kube-object";

import type { LoadPreviousLogs } from "./load-previous-logs.injectable";

export interface PreviousLogsProps {
  pod: Pod;
  container: string;
  instance: "previous" | "current";
}

interface Dependencies {
  loadPreviousLogs: LoadPreviousLogs;
}

type LogsState = { status: "loading" } | { status: "loaded"; logs: string } | { status: "failed"; error: string };

const NonInjectedPreviousLogs = ({ pod, container, instance, loadPreviousLogs }: PreviousLogsProps & Dependencies) => {
  const [state, setState] = useState<LogsState>({ status: "loading" });
  // The pod object is replaced on every watch update; only these change what the logs are
  const podRef = useRef(pod);
  const restartCount = pod.getContainerStatuses().find(({ name }) => name === container)?.restartCount ?? 0;

  podRef.current = pod;

  useEffect(() => {
    const controller = new AbortController();

    setState({ status: "loading" });
    loadPreviousLogs(podRef.current, container, instance, controller.signal).then(
      (logs) => {
        if (!controller.signal.aborted) {
          setState({ status: "loaded", logs });
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setState({ status: "failed", error: errorMessage(error) });
        }
      },
    );

    return () => controller.abort();
  }, [pod.getId(), container, instance, restartCount]);

  return (
    <div className={styles.previousLogs}>
      <div className={styles.previousLogsTitle}>Last {previousLogsTailLines} lines before it stopped</div>
      {state.status === "loading" && <Spinner />}
      {state.status === "failed" && <div className={styles.note}>The logs could not be read: {state.error}</div>}
      {state.status === "loaded" &&
        (state.logs ? (
          <pre className={styles.logs} data-testid="pod-diagnosis-previous-logs">
            {state.logs}
          </pre>
        ) : (
          <div className={styles.note}>The container wrote no logs.</div>
        ))}
    </div>
  );
};

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  if (typeof error === "object" && error !== null && "message" in error && typeof error.message === "string") {
    return error.message;
  }

  return String(error);
}

export const PreviousLogs = withInjectables<Dependencies, PreviousLogsProps>(NonInjectedPreviousLogs, {
  getProps: (di, props) => ({
    ...props,
    loadPreviousLogs: di.inject(loadPreviousLogsInjectable),
  }),
});
