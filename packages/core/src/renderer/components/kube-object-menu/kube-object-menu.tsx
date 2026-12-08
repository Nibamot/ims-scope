/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Copyright (c) OpenLens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Icon } from "@nibamot/icon";
import { PodStatusPhase } from "@nibamot/kube-object";
import { cssNames } from "@nibamot/utilities";
import { withInjectables } from "@ogre-tools/injectable-react";
import { identity } from "es-toolkit";
import { observable, reaction, runInAction } from "mobx";
import { observer } from "mobx-react";
import React from "react";
import apiManagerInjectable from "../../../common/k8s-api/api-manager/manager.injectable";
import userPreferencesStateInjectable from "../../../features/user-preferences/common/state.injectable";
import navigateInjectable from "../../navigation/navigate.injectable";
import withConfirmationInjectable from "../confirm-dialog/with-confirm.injectable";
import createEditResourceTabInjectable from "../dock/edit-resource/edit-resource-tab.injectable";
import hideDetailsInjectable from "../kube-detail-params/hide-details.injectable";
import { MenuActions, MenuItem } from "../menu";
import { MenuItemFilterContext } from "../menu/menu-item-filter";
import clusterNameInjectable from "./cluster-name.injectable";
import { CustomizeToolbarDialog } from "./customize-toolbar-dialog";
import kubeObjectDeleteServiceInjectable from "./kube-object-delete-service.injectable";
import kubeObjectMenuItemsInjectable from "./kube-object-menu-items.injectable";
import onKubeObjectContextMenuOpenInjectable from "./on-context-menu-open.injectable";

import type { KubeObject, Pod } from "@nibamot/kube-object";

import type { IComputedValue } from "mobx";

import type { ApiManager } from "../../../common/k8s-api/api-manager";
import type { UserPreferencesState } from "../../../features/user-preferences/common/state.injectable";
import type { KubeObjectContextMenuItem } from "../../kube-object/handler";
import type { Navigate } from "../../navigation/navigate.injectable";
import type { WithConfirmation } from "../confirm-dialog/with-confirm.injectable";
import type { HideDetails } from "../kube-detail-params/hide-details.injectable";
import type { MenuActionsProps, MenuControls } from "../menu";
import type { DeleteType, KubeObjectDeleteService } from "./kube-object-delete-service.injectable";
import type { OnKubeObjectContextMenuOpen } from "./on-context-menu-open.injectable";

export interface KubeObjectMenuProps<TKubeObject extends KubeObject> extends MenuActionsProps {
  id?: string;
  object: TKubeObject;
  editable?: boolean;
  removable?: boolean;
  onMenuReady?: (controls: MenuControls) => void;
}

interface Dependencies {
  apiManager: ApiManager;
  kubeObjectMenuItems: IComputedValue<React.ElementType[]>;
  clusterName: IComputedValue<string | undefined>;
  hideDetails: HideDetails;
  createEditResourceTab: (kubeObject: KubeObject) => void;
  onContextMenuOpen: OnKubeObjectContextMenuOpen;
  withConfirmation: WithConfirmation;
  navigate: Navigate;
  kubeObjectDeleteService: KubeObjectDeleteService;
  userPreferencesState: UserPreferencesState;
}

@observer
class NonInjectedKubeObjectMenu<Kube extends KubeObject> extends React.Component<
  KubeObjectMenuProps<Kube> & Dependencies
> {
  private readonly disposers: (() => void)[] = [];
  private menuItems = observable.array<KubeObjectContextMenuItem>();
  private readonly customizingToolbar = observable.box(false);

  componentDidUpdate(prevProps: Readonly<KubeObjectMenuProps<Kube> & Dependencies>): void {
    if (prevProps.object !== this.props.object && this.props.object) {
      this.emitOnContextMenuOpen(this.props.object);
    }
  }

  componentDidMount(): void {
    // Capture props before the reactions: mobx-react 9 forbids reading this.props
    // inside a derivation (the reaction data functions). The kube object is updated
    // in place, so tracking the captured instance keeps its observable fields live.
    const { object } = this.props;

    this.disposers.push(
      reaction(
        () => object?.metadata?.deletionTimestamp,
        () => {
          if (this.props.object) {
            this.emitOnContextMenuOpen(this.props.object);
          }
        },
      ),
      reaction(
        () => object?.getFinalizers(),
        () => {
          if (this.props.object) {
            this.emitOnContextMenuOpen(this.props.object);
          }
        },
      ),
    );
  }

  componentWillUnmount(): void {
    this.disposers.forEach((dispose) => dispose());
  }

  private renderDeleteMessage(object: KubeObject, title: string) {
    const breadcrumbParts = [object.getNs(), object.getName()];
    const breadcrumb = breadcrumbParts.filter(identity).join("/");

    return (
      <p>
        {`${title} ${object.kind} `}
        <b>{breadcrumb}</b>
        {" from "}
        <b>{this.props.clusterName.get()}</b>?
      </p>
    );
  }

  private getPodDeleteModes(pod: Pod): DeleteType[] {
    const hasDeletionTimestamp = !!pod.metadata.deletionTimestamp;
    const hasFinalizers = pod.getFinalizers().length > 0;
    const podPhase = pod.getStatusPhase();

    if (!hasDeletionTimestamp) {
      // Pod not yet terminating
      // Force delete should be skipped for terminal phases (Succeeded, Failed, Unknown)
      const skipForceDelete =
        podPhase === PodStatusPhase.SUCCEEDED || podPhase === PodStatusPhase.FAILED || podPhase === "Unknown"; // Unknown is not in the enum, using string

      if (skipForceDelete) {
        return ["delete"];
      } else {
        // For Running, Pending, or undefined phases, allow both options
        if ((pod.spec.terminationGracePeriodSeconds ?? 30) > 0) {
          return ["force_delete", "delete"];
        } else {
          return ["delete"];
        }
      }
    } else {
      // Pod is already terminating (has deletionTimestamp)
      const containerStatuses = pod.getContainerStatuses?.() || [];
      const hasRunningContainers = containerStatuses.some((status) => status.state?.running || status.state?.waiting);

      if (hasFinalizers) {
        // Can't force delete pods with finalizers, must finalize first
        return ["force_finalize"];
      }

      // For terminated pods (Succeeded, Failed, etc), skip force delete as it won't work
      const skipForceDelete =
        podPhase === PodStatusPhase.SUCCEEDED || podPhase === PodStatusPhase.FAILED || podPhase === "Unknown"; // Unknown is not in the enum, using string

      if (skipForceDelete) {
        return ["delete"];
      } else if (hasRunningContainers || podPhase === PodStatusPhase.RUNNING) {
        // Still has running containers or in Running phase - force delete to skip grace period
        return ["force_delete"];
      } else {
        // Containers terminated, normal delete should work
        return ["delete"];
      }
    }
  }

  private getGenericResourceDeleteModes(obj: KubeObject): DeleteType[] {
    const hasDeletionTimestamp = !!obj.metadata.deletionTimestamp;
    const hasFinalizers = obj.getFinalizers().length > 0;

    if (!hasDeletionTimestamp) {
      // Resource not yet terminating
      return ["delete"];
    } else {
      // Resource is terminating
      if (hasFinalizers) {
        return ["force_finalize"];
      } else {
        return ["delete"];
      }
    }
  }

  private renderMenuItems(toolbar = this.props.toolbar) {
    const { object } = this.props;

    return this.props.kubeObjectMenuItems
      .get()
      .map((MenuItem, index) => <MenuItem object={object} toolbar={toolbar} key={`menu-item-${index}`} />);
  }

  private emitOnContextMenuOpen(object: KubeObject) {
    const {
      apiManager,
      editable,
      removable,
      hideDetails,
      createEditResourceTab,
      withConfirmation,
      removeAction,
      onContextMenuOpen,
      navigate,
      updateAction,
      kubeObjectDeleteService,
    } = this.props;

    // Get the latest object from the store to ensure we have current state
    const store = apiManager.getStore(object.selfLink);
    const latestObject = store?.getByPath(object.selfLink) || object;

    const isEditable = editable ?? (Boolean(store?.patch) || Boolean(updateAction));
    const isRemovable = removable ?? (Boolean(store?.remove) || Boolean(removeAction));

    runInAction(() => {
      this.menuItems.clear();

      if (isRemovable) {
        // Determine the appropriate delete modes based on current object state
        const getDeleteModes = (obj: KubeObject): DeleteType[] => {
          if (obj.kind === "Pod") {
            return this.getPodDeleteModes(obj as Pod);
          } else {
            return this.getGenericResourceDeleteModes(obj);
          }
        };

        const getDeleteConfig = (mode: DeleteType) => {
          switch (mode) {
            case "delete":
              return {
                title: "Delete",
                icon: "delete",
                labelOk: "Delete",
              };
            case "force_delete":
              return {
                title: "Force Delete",
                icon: "delete_forever",
                labelOk: "Force Delete",
              };
            case "force_finalize":
              return {
                title: "Force Finalize",
                icon: "delete_sweep",
                labelOk: "Force Finalize",
              };
          }
        };

        const deleteModes = getDeleteModes(latestObject);

        // Add menu items for each available delete mode
        for (const deleteMode of deleteModes) {
          const config = getDeleteConfig(deleteMode);

          this.menuItems.push({
            id: `delete-kube-object-${deleteMode}`,
            title: config.title,
            icon: config.icon,
            onClick: withConfirmation({
              message: this.renderDeleteMessage(latestObject, config.title),
              labelOk: config.labelOk,
              ok: async () => {
                hideDetails();
                await kubeObjectDeleteService.delete(latestObject, deleteMode);
              },
            }),
          });
        }
      }

      if (isEditable) {
        this.menuItems.push({
          id: "edit-kube-object",
          title: "Edit",
          icon: "edit",
          onClick: async () => {
            hideDetails();

            if (updateAction) {
              await updateAction();
            } else {
              createEditResourceTab(latestObject);
            }
          },
        });
      }
    });

    onContextMenuOpen(latestObject, {
      menuItems: this.menuItems,
      navigate,
    });
  }

  private renderContextMenuItems = (object: KubeObject, toolbar = this.props.toolbar) => {
    const { apiManager } = this.props;
    const store = apiManager.getStore(object.selfLink);
    const latestObject = store?.getByPath(object.selfLink) || object;

    return [...this.menuItems]
      .reverse() // This is done because the order that we "grow" is right->left
      .map(({ icon, ...rest }) => ({
        ...rest,
        icon: typeof icon === "string" ? { material: icon } : icon,
      }))
      .map((item, index) => (
        <MenuItem
          key={`context-menu-item-${index}`}
          onClick={() => item.onClick(latestObject)}
          data-testid={`menu-action-${item.title.toLowerCase().replace(/\s+/, "-")}-for-${latestObject.selfLink}`}
        >
          <Icon {...item.icon} interactive={toolbar} tooltip={item.title} />
          <span className="title">{item.title}</span>
        </MenuItem>
      ));
  };

  render() {
    const {
      className,
      editable,
      removable,
      object,
      onMenuReady,
      removeAction, // This is here so we don't pass it down to `<MenuAction>`
      removeConfirmationMessage, // This is here so we don't pass it down to `<MenuAction>`
      updateAction, // This is here so we don't pass it down to `<MenuAction>`
      ...menuProps
    } = this.props;

    const menu = (
      <MenuActions
        id={`menu-actions-for-kube-object-menu-for-${this.props.id ?? object?.getId()}`}
        data-testid={`menu-actions-for-kube-object-menu-for-${this.props.id ?? object?.getId()}`}
        className={cssNames("KubeObjectMenu", className)}
        onOpen={object ? () => this.emitOnContextMenuOpen(object) : undefined}
        onMenuReady={onMenuReady}
        {...menuProps}
      >
        {this.renderMenuItems()}
        {object && this.renderContextMenuItems(object)}
      </MenuActions>
    );

    return menuProps.toolbar && object ? this.renderToolbar(menu, object) : menu;
  }

  /**
   * The toolbar of the details, with the actions the user chose for this kind. The others go to the
   * "More actions" menu at its end, which also opens the choice.
   */
  private renderToolbar(menu: React.ReactElement, object: KubeObject) {
    const { userPreferencesState } = this.props;
    const kind = object.kind;
    const key = (title: string) => `${kind}/${title}`;
    // Read here, where the observer tracks it: the filters run while the menu items render.
    const hidden = new Set(userPreferencesState.hiddenToolbarActions);
    const id = `more-actions-for-kube-object-menu-for-${this.props.id ?? object.getId()}`;
    const closeCustomize = () => this.customizingToolbar.set(false);

    return (
      <>
        <MenuItemFilterContext.Provider value={(title, render) => (hidden.has(key(title)) ? null : render())}>
          {menu}
        </MenuItemFilterContext.Provider>
        <MenuItemFilterContext.Provider value={(title, render) => (hidden.has(key(title)) ? render() : null)}>
          {/* The menu renders in a portal outside the drawer, which closes on a click outside itself. Its
              clicks still bubble here through React, so stopping them keeps the drawer and the dialog open. */}
          <span className="flex" onClick={(event) => event.stopPropagation()}>
            <MenuActions
              id={id}
              data-testid={id}
              className="KubeObjectMenu"
              triggerIcon={{ material: "more_horiz", tooltip: "More actions" }}
              onOpen={() => this.emitOnContextMenuOpen(object)}
            >
              {this.renderMenuItems(false)}
              {this.renderContextMenuItems(object, false)}
              <MenuItemFilterContext.Provider value={undefined}>
                <MenuItem
                  onClick={() => {
                    this.emitOnContextMenuOpen(object);
                    this.customizingToolbar.set(true);
                  }}
                  data-testid={`customize-toolbar-for-${object.getId()}`}
                >
                  <Icon material="tune" />
                  <span className="title">Customize toolbar...</span>
                </MenuItem>
              </MenuItemFilterContext.Provider>
            </MenuActions>
          </span>
        </MenuItemFilterContext.Provider>
        <CustomizeToolbarDialog
          isOpen={this.customizingToolbar.get()}
          close={closeCustomize}
          kind={kind}
          isShown={(title) => !hidden.has(key(title))}
          setShown={(title, shown) =>
            runInAction(() => {
              if (shown) userPreferencesState.hiddenToolbarActions.delete(key(title));
              else userPreferencesState.hiddenToolbarActions.add(key(title));
            })
          }
          showAll={() =>
            runInAction(() => {
              for (const entry of [...userPreferencesState.hiddenToolbarActions]) {
                if (entry.startsWith(`${kind}/`)) userPreferencesState.hiddenToolbarActions.delete(entry);
              }
            })
          }
        >
          {this.renderMenuItems(false)}
          {this.renderContextMenuItems(object, false)}
        </CustomizeToolbarDialog>
      </>
    );
  }
}

export const KubeObjectMenu = withInjectables<Dependencies, KubeObjectMenuProps<KubeObject>>(
  NonInjectedKubeObjectMenu,
  {
    getProps: (di, props) => ({
      ...props,
      clusterName: di.inject(clusterNameInjectable),
      apiManager: di.inject(apiManagerInjectable),
      createEditResourceTab: di.inject(createEditResourceTabInjectable),
      hideDetails: di.inject(hideDetailsInjectable),
      kubeObjectMenuItems: di.inject(kubeObjectMenuItemsInjectable, props.object),
      onContextMenuOpen: di.inject(onKubeObjectContextMenuOpenInjectable),
      navigate: di.inject(navigateInjectable),
      withConfirmation: di.inject(withConfirmationInjectable),
      kubeObjectDeleteService: di.inject(kubeObjectDeleteServiceInjectable),
      userPreferencesState: di.inject(userPreferencesStateInjectable),
    }),
  },
) as <T extends KubeObject>(props: KubeObjectMenuProps<T>) => React.ReactElement;
