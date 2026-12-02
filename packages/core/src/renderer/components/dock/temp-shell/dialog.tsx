/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Button } from "@nibamot/button";
import { secretApiInjectable } from "@nibamot/kube-api-specifics";
import { SecretType } from "@nibamot/kube-object";
import { withInjectables } from "@ogre-tools/injectable-react";
import { action, makeObservable, observable, reaction, runInAction } from "mobx";
import { observer } from "mobx-react";
import React from "react";
import {
  defaultTempShellImage,
  isValidTempShellImage,
  isValidTempShellNamespace,
  isValidTempShellPullSecret,
  isValidTempShellTtl,
  maxTempShellTtlMinutes,
} from "../../../../common/terminal/temp-shell";
import { Dialog } from "../../dialog";
import { Input } from "../../input";
import { inputValidator } from "../../input/input_validators";
import { SubTitle } from "../../layout/sub-title";
import { NamespaceSelect } from "../../namespaces/namespace-select";
import { Select } from "../../select";
import { Wizard, WizardStep } from "../../wizard";
import createTerminalTabInjectable from "../terminal/create-terminal-tab.injectable";
import tempShellPreferencesInjectable from "./preferences.injectable";
import tempShellDialogStateInjectable from "./state.injectable";

import type { SecretApi } from "@nibamot/kube-api";

import type { IObservableValue, IReactionDisposer } from "mobx";

import type { StorageLayer } from "../../../utils/storage-helper";
import type { DialogProps } from "../../dialog";
import type { DockTabCreateSpecific } from "../dock/store";
import type { TempShellPreferences } from "./preferences.injectable";
import type { TempShellDialogState } from "./state.injectable";

export interface TempShellDialogProps extends Partial<DialogProps> {}

interface Dependencies {
  state: IObservableValue<TempShellDialogState | undefined>;
  preferences: StorageLayer<TempShellPreferences>;
  secretApi: SecretApi;
  createTerminalTab: (tabParams: DockTabCreateSpecific) => void;
}

const noPullSecret = "";
const pullSecretTypes: string[] = [SecretType.DockerConfigJson, SecretType.Dockercfg];

const imageValidator = inputValidator({
  message: () => "Enter an image reference, such as registry.example.com/team/debug:1.0",
  validate: (value) => isValidTempShellImage(value.trim()),
});

const pullSecretValidator = inputValidator({
  message: () => "Enter the name of a secret in the selected namespace",
  validate: (value) => value.trim() === "" || isValidTempShellPullSecret(value.trim()),
});

@observer
class NonInjectedTempShellDialog extends React.Component<TempShellDialogProps & Dependencies> {
  @observable namespace = "";
  @observable image = defaultTempShellImage;
  @observable ttlMinutes = "";
  @observable imagePullSecret = noPullSecret;

  /**
   * The namespace's image pull secrets, or `undefined` when they could not be
   * listed (most often for lack of permission): the user then types the name.
   */
  @observable pullSecretNames: string[] | undefined = [];

  private disposeSecretsReaction?: IReactionDisposer;

  constructor(props: TempShellDialogProps & Dependencies) {
    super(props);
    makeObservable(this);
  }

  componentDidMount() {
    this.disposeSecretsReaction = reaction(
      () => (this.props.state.get() ? this.namespace : undefined),
      (namespace) => {
        if (namespace) {
          void this.loadPullSecrets(namespace);
        }
      },
    );
  }

  componentWillUnmount() {
    this.disposeSecretsReaction?.();
  }

  async loadPullSecrets(namespace: string) {
    let names: string[] | undefined;

    try {
      const secrets = (await this.props.secretApi.list({ namespace })) ?? [];

      names = secrets
        .filter((secret) => pullSecretTypes.includes(secret.type))
        .map((secret) => secret.getName())
        .sort();
    } catch {
      names = undefined;
    }

    runInAction(() => {
      // The user may have moved on to another namespace meanwhile.
      if (this.namespace !== namespace) {
        return;
      }

      this.pullSecretNames = names;

      if (names && this.imagePullSecret && !names.includes(this.imagePullSecret)) {
        this.imagePullSecret = noPullSecret;
      }
    });
  }

  onOpen = action(() => {
    const { image, ttlMinutes } = this.props.preferences.get();

    this.namespace = this.props.state.get()?.namespace ?? "default";
    this.image = image || defaultTempShellImage;
    this.ttlMinutes = String(ttlMinutes);
    this.imagePullSecret = noPullSecret;
    this.pullSecretNames = [];
  });

  close = () => {
    this.props.state.set(undefined);
  };

  open = () => {
    const namespace = this.namespace;
    const image = this.image.trim();
    const imagePullSecret = this.imagePullSecret.trim() || undefined;
    const ttlMinutes = Number(this.ttlMinutes);

    if (
      !isValidTempShellNamespace(namespace) ||
      !isValidTempShellImage(image) ||
      (imagePullSecret !== undefined && !isValidTempShellPullSecret(imagePullSecret)) ||
      !isValidTempShellTtl(ttlMinutes)
    ) {
      return;
    }

    this.props.preferences.merge({ image, ttlMinutes });
    this.props.createTerminalTab({
      title: `Temp shell: ${namespace}`,
      tempShell: { namespace, image, imagePullSecret, ttlMinutes },
    });
    this.close();
  };

  renderPullSecret() {
    const { pullSecretNames, imagePullSecret } = this;

    if (pullSecretNames === undefined) {
      return (
        <Input
          id="temp-shell-pull-secret-input"
          placeholder="Secret name (optional)"
          trim
          validators={pullSecretValidator}
          value={imagePullSecret}
          onChange={(value) => (this.imagePullSecret = value)}
        />
      );
    }

    const options = [
      { value: noPullSecret, label: "None" },
      ...pullSecretNames.map((name) => ({ value: name, label: name })),
    ];

    return (
      <Select
        id="temp-shell-pull-secret-input"
        themeName="lens"
        options={options}
        value={imagePullSecret}
        onChange={(option) => (this.imagePullSecret = option?.value ?? noPullSecret)}
      />
    );
  }

  render() {
    const { state, preferences, secretApi, createTerminalTab, ...dialogProps } = this.props;
    const header = <h5>Temp Shell</h5>;

    return (
      <Dialog
        {...dialogProps}
        className="TempShellDialog"
        isOpen={Boolean(state.get())}
        onOpen={this.onOpen}
        close={this.close}
      >
        <Wizard header={header} done={this.close}>
          <WizardStep contentClass="flex flex-col gap-3" nextLabel="Open shell" next={this.open}>
            <p>
              Starts a pod in the namespace and opens a shell in it. The pod is deleted when the tab closes, or when its
              time limit runs out.
            </p>
            <div className="flex gap-3">
              <div className="flex-1">
                <SubTitle title="Namespace" />
                <NamespaceSelect
                  id="temp-shell-namespace-input"
                  themeName="lens"
                  value={this.namespace}
                  onChange={(option) => (this.namespace = option?.value ?? this.namespace)}
                />
              </div>
              <div className="w-40">
                <SubTitle title="Time limit (minutes)" />
                <Input
                  id="temp-shell-ttl-input"
                  type="number"
                  required
                  min={1}
                  max={maxTempShellTtlMinutes}
                  value={this.ttlMinutes}
                  onChange={(value) => (this.ttlMinutes = value)}
                />
              </div>
            </div>
            <div>
              <div className="flex items-center justify-between">
                <SubTitle title="Image" />
                <Button
                  plain
                  type="button"
                  className="temp-shell-reset-image"
                  label="Reset to default"
                  disabled={this.image.trim() === defaultTempShellImage}
                  onClick={() => (this.image = defaultTempShellImage)}
                />
              </div>
              <Input
                id="temp-shell-image-input"
                required
                trim
                placeholder={defaultTempShellImage}
                validators={imageValidator}
                value={this.image}
                onChange={(value) => (this.image = value)}
              />
            </div>
            <div>
              <SubTitle title="Image pull secret" />
              {this.renderPullSecret()}
            </div>
          </WizardStep>
        </Wizard>
      </Dialog>
    );
  }
}

export const TempShellDialog = withInjectables<Dependencies, TempShellDialogProps>(NonInjectedTempShellDialog, {
  getProps: (di, props) => ({
    ...props,
    state: di.inject(tempShellDialogStateInjectable),
    preferences: di.inject(tempShellPreferencesInjectable),
    secretApi: di.inject(secretApiInjectable),
    createTerminalTab: di.inject(createTerminalTabInjectable),
  }),
});
