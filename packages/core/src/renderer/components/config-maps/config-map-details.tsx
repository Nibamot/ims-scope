/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Copyright (c) OpenLens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import "./config-map-details.scss";

import { Button } from "@nibamot/button";
import { ConfigMap } from "@nibamot/kube-object";
import { loggerInjectionToken } from "@nibamot/logger";
import { showErrorNotificationInjectable, showSuccessNotificationInjectable } from "@nibamot/notifications";
import { withInjectables } from "@ogre-tools/injectable-react";
import { isEqual } from "es-toolkit";
import { makeObservable, observable } from "mobx";
import { observer } from "mobx-react";
import React from "react";
import { CopyToClipboardIcon } from "../copy-to-clipboard-icon";
import { DrawerTitle } from "../drawer";
import { MonacoEditor } from "../monaco-editor";
import configMapStoreInjectable from "./store.injectable";

import type { Logger } from "@nibamot/logger";
import type { ShowNotification } from "@nibamot/notifications";

import type { KubeObjectDetailsProps } from "../kube-object-details";
import type { ConfigMapStore } from "./store";

export interface ConfigMapDetailsProps extends KubeObjectDetailsProps<ConfigMap> {}

interface Dependencies {
  configMapStore: ConfigMapStore;
  logger: Logger;
  showSuccessNotification: ShowNotification;
  showErrorNotification: ShowNotification;
}

@observer
class NonInjectedConfigMapDetails extends React.Component<ConfigMapDetailsProps & Dependencies> {
  @observable isSaving = false;
  @observable data = observable.map<string, string | undefined>();

  constructor(props: ConfigMapDetailsProps & Dependencies) {
    super(props);
    makeObservable(this);
  }

  componentDidMount() {
    this.showData();
  }

  componentDidUpdate(prevProps: ConfigMapDetailsProps & Dependencies) {
    // The store builds a new object for every change of the config map in the
    // cluster, a change of its metadata only included, while the drawer keeps
    // this component. Show the newest data when the data changed, and keep the
    // unsaved edits when it did not.
    if (!isEqual(prevProps.object?.data, this.props.object?.data)) {
      this.showData();
    }
  }

  private showData() {
    const { object: configMap } = this.props;

    if (configMap) {
      this.data.replace(configMap.data);
    }
  }

  save = () => {
    const { object: configMap, configMapStore } = this.props;

    void (async () => {
      try {
        this.isSaving = true;
        await configMapStore.update(configMap, {
          ...configMap,
          data: Object.fromEntries(this.data),
        });
        this.props.showSuccessNotification(
          <p>
            {"ConfigMap "}
            <b>{configMap.getName()}</b>
            {" successfully updated."}
          </p>,
        );
      } catch (error) {
        this.props.showErrorNotification(`Failed to save config map: ${String(error)}`);
      } finally {
        this.isSaving = false;
      }
    })();
  };

  render() {
    const { object: configMap, logger } = this.props;

    if (!configMap) {
      return null;
    }

    if (!(configMap instanceof ConfigMap)) {
      logger.error("[ConfigMapDetails]: passed object that is not an instanceof ConfigMap", configMap);

      return null;
    }

    const data = Array.from(this.data.entries());

    return (
      <div className="ConfigMapDetails">
        {data.length > 0 && (
          <>
            <DrawerTitle>Data</DrawerTitle>
            {data.map(([name, value = ""]) => (
              <div key={name} className="data">
                <div className="name flex items-center gap-2">
                  {name}
                  <CopyToClipboardIcon
                    value={() => this.data.get(name) ?? ""}
                    data-testid={`config-map-data-${name}-copy`}
                  />
                </div>
                <MonacoEditor
                  id={`config-map-data-${name}`}
                  style={{
                    resize: "vertical",
                    overflow: "hidden",
                    border: "1px solid var(--borderFaintColor)",
                    borderRadius: "4px",
                  }}
                  value={value}
                  onChange={(v) => this.data.set(name, v)}
                  setInitialHeight
                  options={{
                    scrollbar: {
                      alwaysConsumeMouseWheel: false,
                    },
                  }}
                />
              </div>
            ))}
            <Button primary label="Save" waiting={this.isSaving} className="save-btn" onClick={this.save} />
          </>
        )}
      </div>
    );
  }
}

export const ConfigMapDetails = withInjectables<Dependencies, ConfigMapDetailsProps>(NonInjectedConfigMapDetails, {
  getProps: (di, props) => ({
    ...props,
    configMapStore: di.inject(configMapStoreInjectable),
    showSuccessNotification: di.inject(showSuccessNotificationInjectable),
    showErrorNotification: di.inject(showErrorNotificationInjectable),
    logger: di.inject(loggerInjectionToken),
  }),
});
