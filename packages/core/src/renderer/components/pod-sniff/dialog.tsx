/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Button } from "@nibamot/button";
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

import type { IObservableValue } from "mobx";

import type { PodSniffSpec, PodSniffViewer } from "../../../common/terminal/pod-sniff";
import type { StorageLayer } from "../../utils/storage-helper";
import type { DialogProps } from "../dialog";
import type { DockTabCreateSpecific } from "../dock/dock/store";
import type { CreatePodTrafficTab } from "../dock/pod-traffic/create-pod-traffic-tab.injectable";
import type { PodSniffPreferences } from "./preferences.injectable";
import type { PodSniffDialogState } from "./state.injectable";

export interface PodSniffDialogProps extends Partial<DialogProps> {}

interface Dependencies {
  state: IObservableValue<PodSniffDialogState | undefined>;
  preferences: StorageLayer<PodSniffPreferences>;
  createTerminalTab: (tabParams: DockTabCreateSpecific) => void;
  createPodTrafficTab: CreatePodTrafficTab;
}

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
  });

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

    const { viewer } = this;
    const podSniff: PodSniffSpec = {
      namespace: target.namespace,
      pod: target.pod,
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
      viewer,
    });

    if (viewer === "app") {
      this.props.createPodTrafficTab(podSniff);
    } else {
      this.props.createTerminalTab({ title: `Capture: ${target.pod}`, podSniff });
    }

    this.close();
  };

  render() {
    const { state, preferences, createTerminalTab, createPodTrafficTab, ...dialogProps } = this.props;
    const target = state.get();

    return (
      <Dialog
        {...dialogProps}
        className="PodSniffDialog"
        isOpen={Boolean(target)}
        onOpen={this.onOpen}
        close={this.close}
      >
        <Wizard header={<h5>Capture Pod Traffic</h5>} done={this.close}>
          <WizardStep contentClass="flex flex-col gap-3" nextLabel="Start capture" next={this.start}>
            <p>
              Adds a capture container to <b>{target ? `${target.namespace}/${target.pod}` : ""}</b> and streams its
              traffic to this computer. The pod is not restarted or changed otherwise. The container stays listed in the
              pod, stopped, until the pod is replaced.
            </p>
            <div>
              <SubTitle title="Show the traffic" />
              <RadioGroup<PodSniffViewer>
                className="pod-sniff-viewer flex flex-col gap-2"
                value={this.viewer}
                onChange={(value) => (this.viewer = value)}
              >
                <Radio label="In Wireshark" value="wireshark" />
                <Radio label="In IMS-Scope: HTTP, DNS and TLS requests, decoded by tshark" value="app" />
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
              {this.viewer === "app" && (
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
  }),
});
