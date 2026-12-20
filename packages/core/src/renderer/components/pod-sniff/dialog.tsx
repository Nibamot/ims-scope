/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Button } from "@nibamot/button";
import { podApiInjectable } from "@nibamot/kube-api-specifics";
import { withInjectables } from "@ogre-tools/injectable-react";
import { action, makeObservable, observable } from "mobx";
import { observer } from "mobx-react";
import React from "react";
import {
  defaultPodSniffDurationMinutes,
  defaultPodSniffInterface,
  isValidPodSniffDuration,
  isValidPodSniffFilter,
  isValidPodSniffInterface,
  isValidPodSniffPacketLimit,
  isValidPodSniffViewer,
  isValidWiresharkPath,
  maxPodSniffDurationMinutes,
  maxPodSniffFilterLength,
  maxPodSniffPacketLimit,
  maxPodSniffPods,
} from "../../../common/terminal/pod-sniff";
import { defaultTempShellImage, isValidTempShellImage } from "../../../common/terminal/temp-shell";
import { Dialog } from "../dialog";
import createPodTrafficTabInjectable from "../dock/pod-traffic/create-pod-traffic-tab.injectable";
import createTerminalTabInjectable from "../dock/terminal/create-terminal-tab.injectable";
import { Input } from "../input";
import { inputValidator } from "../input/input_validators";
import { SubTitle } from "../layout/sub-title";
import { Radio, RadioGroup } from "../radio";
import { Wizard, WizardStep } from "../wizard";
import podSniffPreferencesInjectable from "./preferences.injectable";
import podSniffDialogStateInjectable from "./state.injectable";
import { capturablePods } from "./workload-pods";

import type { PodApi } from "@nibamot/kube-api";

import type { IObservableValue } from "mobx";

import type { PodSniffSpec, PodSniffViewer } from "../../../common/terminal/pod-sniff";
import type { StorageLayer } from "../../utils/storage-helper";
import type { DialogProps } from "../dialog";
import type { DockTabCreateSpecific } from "../dock/dock/store";
import type { CreatePodTrafficTab } from "../dock/pod-traffic/create-pod-traffic-tab.injectable";
import type { PodSniffPreferences } from "./preferences.injectable";
import type { PodSniffDialogState, PodSniffDialogWorkload } from "./state.injectable";

export interface PodSniffDialogProps extends Partial<DialogProps> {}

interface Dependencies {
  state: IObservableValue<PodSniffDialogState | undefined>;
  preferences: StorageLayer<PodSniffPreferences>;
  createTerminalTab: (tabParams: DockTabCreateSpecific) => void;
  createPodTrafficTab: CreatePodTrafficTab;
  podApi: PodApi;
}

/** A workload's pods, as the dialog loads them. */
type WorkloadPods = { state: "loading" } | { state: "loaded"; pods: string[] } | { state: "failed"; error: string };

const imageValidator = inputValidator({
  message: () => "Enter an image reference that has tcpdump, such as nicolaka/netshoot",
  validate: (value) => isValidTempShellImage(value.trim()),
});

const interfaceValidator = inputValidator({
  message: () => 'Enter an interface name, such as eth0, or "any"',
  validate: (value) => isValidPodSniffInterface(value.trim()),
});

const filterValidator = inputValidator({
  message: () => `At most ${maxPodSniffFilterLength} characters, on one line`,
  validate: (value) => isValidPodSniffFilter(value.trim()),
});

const packetLimitValidator = inputValidator({
  message: () => `Leave empty for no limit, or 1 to ${maxPodSniffPacketLimit}`,
  validate: (value) => value.trim() === "" || isValidPodSniffPacketLimit(Number(value)),
});

const wiresharkPathValidator = inputValidator({
  message: () => "Enter the full path of the Wireshark program",
  validate: (value) => value.trim() === "" || isValidWiresharkPath(value.trim()),
});

@observer
class NonInjectedPodSniffDialog extends React.Component<PodSniffDialogProps & Dependencies> {
  @observable image = defaultTempShellImage;
  @observable interface = defaultPodSniffInterface;
  @observable filter = "";
  @observable durationMinutes = String(defaultPodSniffDurationMinutes);
  @observable packetLimit = "";
  @observable wiresharkPath = "";
  @observable viewer: PodSniffViewer = "wireshark";
  @observable.ref workloadPods: WorkloadPods = { state: "loading" };

  constructor(props: PodSniffDialogProps & Dependencies) {
    super(props);
    makeObservable(this);
  }

  onOpen = action(() => {
    const preferences = this.props.preferences.get();

    this.image = preferences.image || defaultTempShellImage;
    this.interface = preferences.interface || defaultPodSniffInterface;
    this.durationMinutes = String(preferences.durationMinutes || defaultPodSniffDurationMinutes);
    this.wiresharkPath = preferences.wiresharkPath ?? "";
    this.viewer = isValidPodSniffViewer(preferences.viewer ?? "") ? preferences.viewer : "wireshark";
    this.filter = "";
    this.packetLimit = "";

    const target = this.props.state.get();

    if (target?.workload) {
      void this.loadWorkloadPods(target.namespace, target.workload);
    }
  });

  loadWorkloadPods = async (namespace: string, workload: PodSniffDialogWorkload) => {
    this.workloadPods = { state: "loading" };

    try {
      const pods = await this.props.podApi.list({ namespace }, { labelSelector: workload.selector });

      // The dialog was closed, or opened for another workload, meanwhile.
      if (this.props.state.get()?.workload === workload) {
        this.workloadPods = { state: "loaded", pods: capturablePods(pods ?? [], workload) };
      }
    } catch (error) {
      if (this.props.state.get()?.workload === workload) {
        this.workloadPods = { state: "failed", error: String(error) };
      }
    }
  };

  /** The pods to capture of the workload, at most {@link maxPodSniffPods}. */
  get selectedWorkloadPods(): string[] {
    return this.workloadPods.state === "loaded" ? this.workloadPods.pods.slice(0, maxPodSniffPods) : [];
  }

  close = () => {
    this.props.state.set(undefined);
  };

  start = () => {
    const target = this.props.state.get();
    const image = this.image.trim();
    const iface = this.interface.trim();
    const filter = this.filter.trim() || undefined;
    const durationMinutes = Number(this.durationMinutes);
    const packetLimit = this.packetLimit.trim() ? Number(this.packetLimit) : undefined;
    const wiresharkPath = this.wiresharkPath.trim() || undefined;

    if (
      !target ||
      !isValidTempShellImage(image) ||
      !isValidPodSniffInterface(iface) ||
      (filter !== undefined && !isValidPodSniffFilter(filter)) ||
      !isValidPodSniffDuration(durationMinutes) ||
      (packetLimit !== undefined && !isValidPodSniffPacketLimit(packetLimit)) ||
      (wiresharkPath !== undefined && !isValidWiresharkPath(wiresharkPath))
    ) {
      return;
    }

    const pods = target.workload ? this.selectedWorkloadPods : [target.pod];

    if (pods.length === 0) {
      return;
    }

    // A workload's pods are shown together in the app: Wireshark would need a
    // window for each.
    const viewer = target.workload ? "app" : this.viewer;
    const podSniff: PodSniffSpec = {
      namespace: target.namespace,
      pod: pods[0],
      ...(target.workload ? { pods, workload: `${target.workload.kind}/${target.workload.name}` } : {}),
      image,
      interface: iface,
      filter,
      durationMinutes,
      packetLimit,
      wiresharkPath,
      ...(viewer === "app" ? { viewer } : {}),
      expiresAt: Date.now() + durationMinutes * 60 * 1000,
    };

    this.props.preferences.merge({
      image,
      interface: iface,
      durationMinutes,
      wiresharkPath: wiresharkPath ?? "",
      // A workload has no choice of viewer: keep the one made for pods.
      ...(target.workload ? {} : { viewer }),
    });

    if (viewer === "app") {
      this.props.createPodTrafficTab(podSniff);
    } else {
      this.props.createTerminalTab({ title: `Capture: ${podSniff.pod}`, podSniff });
    }

    this.close();
  };

  renderWorkloadIntro(namespace: string, workload: PodSniffDialogWorkload) {
    const name = (
      <b>
        {workload.kind} {namespace}/{workload.name}
      </b>
    );
    const { workloadPods } = this;

    if (workloadPods.state === "loading") {
      return <p>Looking for the running pods of {name} ...</p>;
    }

    if (workloadPods.state === "failed") {
      return (
        <p>
          The pods of {name} could not be listed: {workloadPods.error}
        </p>
      );
    }

    const { pods } = workloadPods;

    if (pods.length === 0) {
      return <p>{name} has no running pod on a Linux node to capture.</p>;
    }

    return (
      <>
        <p>
          Adds a capture container to{" "}
          {pods.length === 1 ? "the one running pod" : `each of the ${this.selectedWorkloadPods.length} running pods`}{" "}
          of {name} and streams their traffic to this computer, where it is shown together in IMS-Scope. The pods are
          not restarted or changed otherwise. The containers stay listed in the pods, stopped, until the pods are
          replaced. Pods started after the capture are not captured.
        </p>
        {pods.length > maxPodSniffPods && (
          <p>
            It has {pods.length} running pods: the first {maxPodSniffPods} are captured.
          </p>
        )}
        <small className="opacity-70">{this.selectedWorkloadPods.join(", ")}</small>
      </>
    );
  }

  render() {
    const { state, preferences, createTerminalTab, createPodTrafficTab, podApi, ...dialogProps } = this.props;
    const target = state.get();
    const workload = target?.workload;

    return (
      <Dialog
        {...dialogProps}
        className="PodSniffDialog"
        isOpen={Boolean(target)}
        onOpen={this.onOpen}
        close={this.close}
      >
        <Wizard
          header={<h5>{workload ? `Capture ${workload.kind} Traffic` : "Capture Pod Traffic"}</h5>}
          done={this.close}
        >
          <WizardStep
            contentClass="flex flex-col gap-3"
            nextLabel="Start capture"
            next={this.start}
            disabledNext={Boolean(workload) && this.selectedWorkloadPods.length === 0}
          >
            {workload ? (
              this.renderWorkloadIntro(target.namespace, workload)
            ) : (
              <p>
                Adds a capture container to <b>{target ? `${target.namespace}/${target.pod}` : ""}</b> and streams its
                traffic to this computer. The pod is not restarted or changed otherwise. The container stays listed in
                the pod, stopped, until the pod is replaced.
              </p>
            )}
            <div hidden={Boolean(workload)}>
              <SubTitle title="Show the traffic" />
              <RadioGroup<PodSniffViewer>
                className="pod-sniff-viewer flex flex-col gap-2"
                value={this.viewer}
                onChange={(value) => (this.viewer = value)}
              >
                <Radio label="In Wireshark" value="wireshark" />
                <Radio
                  label="In IMS-Scope: HTTP, DNS and TLS requests decoded by tshark, and every other connection"
                  value="app"
                />
              </RadioGroup>
            </div>
            <div>
              <SubTitle title="Filter (tcpdump syntax)" />
              <Input
                id="pod-sniff-filter-input"
                placeholder="All traffic, or for example: port 443 and host 10.0.0.5"
                validators={filterValidator}
                value={this.filter}
                onChange={(value) => (this.filter = value)}
              />
            </div>
            <div className="flex gap-3">
              <div className="flex-1">
                <SubTitle title="Interface" />
                <Input
                  id="pod-sniff-interface-input"
                  required
                  trim
                  placeholder={defaultPodSniffInterface}
                  validators={interfaceValidator}
                  value={this.interface}
                  onChange={(value) => (this.interface = value)}
                />
              </div>
              <div className="flex-1">
                <SubTitle title="Time limit (min)" />
                <Input
                  id="pod-sniff-duration-input"
                  type="number"
                  required
                  min={1}
                  max={maxPodSniffDurationMinutes}
                  value={this.durationMinutes}
                  onChange={(value) => (this.durationMinutes = value)}
                />
              </div>
              <div className="flex-1">
                <SubTitle title="Packet limit" />
                <Input
                  id="pod-sniff-packet-limit-input"
                  placeholder="None"
                  validators={packetLimitValidator}
                  value={this.packetLimit}
                  onChange={(value) => (this.packetLimit = value)}
                />
              </div>
            </div>
            <div>
              <div className="flex items-center justify-between">
                <SubTitle title="Image" />
                <Button
                  plain
                  type="button"
                  className="pod-sniff-reset-image"
                  label="Reset to default"
                  disabled={this.image.trim() === defaultTempShellImage}
                  onClick={() => (this.image = defaultTempShellImage)}
                />
              </div>
              <Input
                id="pod-sniff-image-input"
                required
                trim
                placeholder={defaultTempShellImage}
                validators={imageValidator}
                value={this.image}
                onChange={(value) => (this.image = value)}
              />
              <small className="opacity-70">
                Pulled with the pod's own image pull secrets: a capture container cannot bring its own.
              </small>
            </div>
            <div>
              <SubTitle title="Wireshark path" />
              <Input
                id="pod-sniff-wireshark-input"
                trim
                placeholder="Found automatically"
                validators={wiresharkPathValidator}
                value={this.wiresharkPath}
                onChange={(value) => (this.wiresharkPath = value)}
              />
              {(workload || this.viewer === "app") && (
                <small className="opacity-70">tshark, which comes with Wireshark, is looked for next to it.</small>
              )}
            </div>
          </WizardStep>
        </Wizard>
      </Dialog>
    );
  }
}

export const PodSniffDialog = withInjectables<Dependencies, PodSniffDialogProps>(NonInjectedPodSniffDialog, {
  getProps: (di, props) => ({
    ...props,
    state: di.inject(podSniffDialogStateInjectable),
    preferences: di.inject(podSniffPreferencesInjectable),
    createTerminalTab: di.inject(createTerminalTabInjectable),
    createPodTrafficTab: di.inject(createPodTrafficTabInjectable),
    podApi: di.inject(podApiInjectable),
  }),
});
