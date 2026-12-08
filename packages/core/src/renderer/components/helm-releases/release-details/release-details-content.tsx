/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Copyright (c) OpenLens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import "./release-details.scss";

import { Button } from "@nibamot/button";
import { Link } from "@nibamot/routing";
import { Spinner } from "@nibamot/spinner";
import { stopPropagation } from "@nibamot/utilities";
import { withInjectables } from "@ogre-tools/injectable-react";
import { kebabCase } from "es-toolkit";
import { observer } from "mobx-react";
import { useState } from "react";
import { ReleaseResourceMap } from "../../../../features/helm-release-map/renderer/release-resource-map";
import { Badge } from "../../badge";
import { Checkbox } from "../../checkbox";
import { CopyToClipboardIcon } from "../../copy-to-clipboard-icon";
import { DrawerItem, DrawerTitle } from "../../drawer";
import { SubTitle } from "../../layout/sub-title";
import { LocaleDate } from "../../locale-date";
import { MonacoEditor } from "../../monaco-editor";
import { Table, TableCell, TableHead, TableRow } from "../../table";
import releaseDetailsModelInjectable from "./release-details-model/release-details-model.injectable";

import type {
  ConfigurationInput,
  MinimalResourceGroup,
  OnlyUserSuppliedValuesAreShownToggle,
  ReleaseDetailsModel,
} from "./release-details-model/release-details-model.injectable";
import type { TargetHelmRelease } from "./target-helm-release.injectable";

interface ReleaseDetailsContentProps {
  targetRelease: TargetHelmRelease;
}

interface Dependencies {
  model: ReleaseDetailsModel;
}

const NonInjectedReleaseDetailsContent = observer(({ model }: Dependencies & ReleaseDetailsContentProps) => {
  const loadingError = model.loadingError.get();

  if (loadingError) {
    return <div data-testid="helm-release-detail-error">Failed to load release: {loadingError}</div>;
  }

  return (
    <div>
      <DrawerItem name="Chart" className="chart">
        <div className="flex gap-2 items-center">
          <span>{model.release.chart}</span>

          <Button
            primary
            label="Upgrade"
            className="ml-auto mr-0 upgrade"
            onClick={model.startUpgradeProcess}
            data-testid="helm-release-upgrade-button"
          />
        </div>
      </DrawerItem>

      <DrawerItem name="Updated">
        {model.release.getUpdated()} ago (<LocaleDate date={model.release.updated} />)
      </DrawerItem>

      <DrawerItem name="Namespace">{model.release.getNs()}</DrawerItem>

      <DrawerItem name="Version" onClick={stopPropagation}>
        <div className="version flex gap-2 items-center">
          <span>{model.release.getVersion()}</span>
        </div>
      </DrawerItem>

      <DrawerItem name="Status" className="status" labelsOnly>
        <Badge label={model.release.getStatus()} className={kebabCase(model.release.getStatus())} />
      </DrawerItem>

      <ReleaseValues
        releaseId={model.id}
        configuration={model.configuration}
        onlyUserSuppliedValuesAreShown={model.onlyUserSuppliedValuesAreShown}
      />

      <DrawerTitle>Notes</DrawerTitle>

      {model.notes && <div className="notes">{model.notes}</div>}

      <ReleaseResources model={model} />
    </div>
  );
});

const ReleaseResources = observer(({ model }: { model: ReleaseDetailsModel }) => {
  const [view, setView] = useState<"map" | "list">("map");

  if (model.groupedResources.length === 0) {
    return <DrawerTitle>Resources</DrawerTitle>;
  }

  return (
    <>
      <DrawerTitle className="flex items-center gap-2">
        Resources
        <span className="ml-auto flex gap-1">
          <Button
            plain={view !== "map"}
            primary={view === "map"}
            label="Map"
            onClick={() => setView("map")}
            data-testid="helm-release-resources-map-view"
          />
          <Button
            plain={view !== "list"}
            primary={view === "list"}
            label="List"
            onClick={() => setView("list")}
            data-testid="helm-release-resources-list-view"
          />
        </span>
      </DrawerTitle>

      {view === "map" ? (
        <ReleaseResourceMap
          resources={model.resources}
          namespace={model.release.getNs()}
          release={model.release.getName()}
        />
      ) : (
        <div className="resources">
          {model.groupedResources.map((group) => (
            <ResourceGroup key={group.kind} group={group} />
          ))}
        </div>
      )}
    </>
  );
});

export const ReleaseDetailsContent = withInjectables<Dependencies, ReleaseDetailsContentProps>(
  NonInjectedReleaseDetailsContent,
  {
    getPlaceholder: () => <Spinner center data-testid="helm-release-detail-content-spinner" />,

    getProps: async (di, props) => ({
      model: await di.inject(releaseDetailsModelInjectable, props.targetRelease),
      ...props,
    }),
  },
);

const ResourceGroup = ({ group: { kind, isNamespaced, resources } }: { group: MinimalResourceGroup }) => (
  <>
    <SubTitle title={kind} />

    <Table scrollable={false}>
      <TableHead sticky={false}>
        <TableCell className="name">Name</TableCell>

        {isNamespaced && <TableCell className="namespace">Namespace</TableCell>}
      </TableHead>

      {resources.map(({ detailsUrl, name, namespace, uid }) => (
        <TableRow key={uid}>
          <TableCell className="name">{detailsUrl ? <Link to={detailsUrl}>{name}</Link> : name}</TableCell>

          {isNamespaced && <TableCell className="namespace">{namespace}</TableCell>}
        </TableRow>
      ))}
    </Table>
  </>
);

interface ReleaseValuesProps {
  releaseId: string;
  configuration: ConfigurationInput;
  onlyUserSuppliedValuesAreShown: OnlyUserSuppliedValuesAreShownToggle;
}

const ReleaseValues = observer(({ releaseId, configuration, onlyUserSuppliedValuesAreShown }: ReleaseValuesProps) => {
  const configurationIsLoading = configuration.isLoading.get();

  return (
    <div className="values">
      <DrawerTitle className="flex items-center gap-2">
        Values
        <CopyToClipboardIcon value={() => configuration.nonSavedValue.get()} data-testid="helm-release-values-copy" />
      </DrawerTitle>

      <div className="flex flex-col gap-2">
        <Checkbox
          label="User-supplied values only"
          value={onlyUserSuppliedValuesAreShown.value.get()}
          onChange={onlyUserSuppliedValuesAreShown.toggle}
          disabled={configurationIsLoading}
          data-testid="user-supplied-values-only-checkbox"
        />

        <MonacoEditor
          id={`helm-release-configuration-${releaseId}`}
          style={{ minHeight: 300 }}
          value={configuration.nonSavedValue.get()}
          onChange={configuration.onChange}
        />

        <Button
          primary
          label="Save"
          waiting={configuration.isSaving.get()}
          disabled={configurationIsLoading}
          onClick={configuration.save}
          data-testid="helm-release-configuration-save-button"
        />
      </div>
    </div>
  );
});
