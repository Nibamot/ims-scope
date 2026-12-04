/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Copyright (c) OpenLens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import "./resource-selector.scss";

import { observer } from "mobx-react";
import { Badge } from "../../badge";
import { Select } from "../../select";
import { findOptimalDefaultContainerOfPod } from "./default-container-helper";

import type { Pod } from "@nibamot/kube-object";

import type { MultiValue, SingleValue } from "react-select";

import type { SelectOption } from "../../select";
import type { LogTabViewModel } from "./logs-view-model";

export interface LogResourceSelectorProps {
  model: LogTabViewModel;
}

function getMergedPodsBadge(model: LogTabViewModel) {
  const sourcePods = model.logSourcePods.get();
  const workloadPods = model.workloadPods.get();
  const containerCount = model.containers.get().length;
  const names = sourcePods.map((pod) => pod.getName()).join(", ");
  const count = `${sourcePods.length} ${sourcePods.length === 1 ? "pod" : "pods"}`;

  if (sourcePods.length === workloadPods.length) {
    return { label: count, tooltip: names };
  }

  const why =
    containerCount > 1
      ? `, as every pod is read for each of the ${containerCount} containers and a tab reads at most ${model.maxCombinedLogsPods.get()} logs`
      : "";

  return {
    label: `${sourcePods.length} of ${workloadPods.length} pods`,
    tooltip: `Only the first ${sourcePods.length} pods by name are read${why}: ${names}. Set how many in Preferences > Kubernetes > Logs.`,
  };
}

export const LogResourceSelector = observer(({ model }: LogResourceSelectorProps) => {
  const tabData = model.logTabData.get();

  if (!tabData) {
    return null;
  }

  const { owner, namespace } = tabData;
  const isMerged = model.isMerged.get();
  const pod = model.pod.get();

  // The tab of a single pod has nothing to show without it. A combined tab
  // keeps its header while the workload has no pods, for instance in the
  // middle of a rollout.
  if (!pod && !isMerged) {
    return null;
  }

  // Sibling pods (for the switcher dropdown) are only relevant -- and only
  // looked up -- outside of merged mode, where a combined-logs tab's pods
  // come from `logSourcePods` instead (rendered separately below).
  const podOptions = isMerged
    ? []
    : model.pods.get().map((pod) => ({
        value: pod,
        label: pod.getName(),
      }));
  const selectedContainers = model.containers.get();
  const onContainersChange = (options: MultiValue<SelectOption<string>>) => {
    // The tab shows at least one container: removing the last one is ignored.
    if (options.length === 0) {
      return;
    }

    const names = options.map((option) => option.value);

    model.updateLogTabData({
      selectedContainer: names[0],
      selectedContainers: names.length > 1 ? names : undefined,
    });
    model.reloadLogs();
  };

  const onPodChange = (option: SingleValue<SelectOption<Pod>>) => {
    if (!option) {
      return;
    }

    // The containers the other pod has too stay selected.
    const names = new Set(option.value.getAllContainers().map((container) => container.name));
    const kept = selectedContainers.filter((name) => names.has(name));

    model.updateLogTabData({
      selectedPodId: option.value.getId(),
      selectedContainer: kept[0] ?? findOptimalDefaultContainerOfPod(option.value)?.name,
      selectedContainers: kept.length > 1 ? kept : undefined,
    });
    model.renameTab(`Pod ${option.value.getName()}`);
    model.reloadLogs();
  };

  const defaultContainer = pod ? findOptimalDefaultContainerOfPod(pod) : undefined;

  // The label stays a plain string, so that the select can still filter the options by it.
  // The chips of the selected containers keep their plain names, which also
  // name their remove buttons for screen readers.
  const formatContainerOptionLabel = (option: SelectOption<string>, { context }: { context: "menu" | "value" }) =>
    context === "menu" && option.value === defaultContainer?.name ? (
      <>
        {option.label}
        <span className="text-secondary">{" (default)"}</span>
      </>
    ) : (
      option.label
    );

  const containerSelectOptions = [
    {
      label: "Containers",
      options: (pod?.getContainers() ?? []).map((container) => ({
        value: container.name,
        label: container.name,
      })),
    },
    {
      label: "Init Containers",
      options: (pod?.getInitContainers() ?? []).map((container) => ({
        value: container.name,
        label: container.name,
      })),
    },
  ];

  return (
    <div className="LogResourceSelector flex gap-2 items-center">
      <span>Namespace</span> <Badge data-testid="namespace-badge" label={pod?.getNs() ?? namespace} />
      {owner && (
        <>
          <span>Owner</span> <Badge data-testid="namespace-badge" label={`${owner.kind} ${owner.name}`} />
        </>
      )}
      {isMerged ? (
        <>
          <span>Pods</span>
          <Badge data-testid="merged-pods-badge" {...getMergedPodsBadge(model)} />
        </>
      ) : (
        <>
          <span>Pod</span>
          <Select
            options={podOptions}
            value={pod}
            isClearable={false}
            onChange={onPodChange}
            className="pod-selector"
            menuClass="pod-selector-menu"
          />
        </>
      )}
      {pod && (
        <>
          <span>{selectedContainers.length > 1 ? "Containers" : "Container"}</span>
          <Select<string, SelectOption<string>, true>
            id="container-selector-input"
            options={containerSelectOptions}
            value={selectedContainers}
            onChange={onContainersChange}
            formatOptionLabel={formatContainerOptionLabel}
            className="container-selector"
            menuClass="container-selector-menu"
            isMulti
            isClearable={false}
            closeMenuOnSelect={false}
            // The last container cannot be removed.
            components={selectedContainers.length > 1 ? undefined : { MultiValueRemove: () => null }}
            controlShouldRenderValue
          />
        </>
      )}
    </div>
  );
});
