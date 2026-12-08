/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import "@testing-library/jest-dom/vitest";

import { KubeObject } from "@nibamot/kube-object";
import { getInjectable } from "@ogre-tools/injectable";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { computed, runInAction } from "mobx";
import directoryForTempInjectable from "../../../common/app-paths/directory-for-temp/directory-for-temp.injectable";
import directoryForUserDataInjectable from "../../../common/app-paths/directory-for-user-data/directory-for-user-data.injectable";
import { Cluster } from "../../../common/cluster/cluster";
import apiManagerInjectable from "../../../common/k8s-api/api-manager/manager.injectable";
import clustersStateInjectable from "../../../features/cluster/storage/common/state.injectable";
import userPreferencesStateInjectable from "../../../features/user-preferences/common/state.injectable";
import activeEntityIdInjectable from "../../api/catalog/entity/active-entity-id.injectable";
import hostedClusterIdInjectable from "../../cluster-frame-context/hosted-cluster-id.injectable";
import { getDiForUnitTesting } from "../../getDiForUnitTesting";
import { MenuItem } from "../menu";
import { menuItemTitle } from "../menu/menu-item-filter";
import { renderFor } from "../test-utils/renderFor";
import { KubeObjectMenu } from "./index";
import { kubeObjectMenuItemInjectionToken } from "./kube-object-menu-item-injection-token";

import type { DiContainer } from "@ogre-tools/injectable";
import type { UserEvent } from "@testing-library/user-event";

import type { ApiManager } from "../../../common/k8s-api/api-manager";
import type { UserPreferencesState } from "../../../features/user-preferences/common/state.injectable";
import type { DiRender } from "../test-utils/renderFor";

const menuItem = (title: string, orderNumber: number) =>
  getInjectable({
    id: `test-menu-item-${title}`,
    instantiate: () => ({
      apiVersions: ["v1"],
      kind: "Pod",
      enabled: computed(() => true),
      orderNumber,
      Component: () => (
        <MenuItem data-testid={`item-${title}`}>
          <span className="title">{title}</span>
        </MenuItem>
      ),
    }),
    injectionToken: kubeObjectMenuItemInjectionToken,
  });

const pod = KubeObject.create({
  apiVersion: "v1",
  kind: "Pod",
  metadata: { uid: "pod-uid", name: "web", resourceVersion: "1", namespace: "team", selfLink: "/api/v1/pods/web" },
});

describe("menuItemTitle", () => {
  it("reads the title element, without a trailing ellipsis", () => {
    expect(
      menuItemTitle(
        <>
          <i>icon</i>
          <span className="title">Set image...</span>
        </>,
      ),
    ).toBe("Set image");
    expect(
      menuItemTitle([
        <span key="a" className="other title">
          {"Shell"}
        </span>,
      ]),
    ).toBe("Shell");
    expect(menuItemTitle(<span>no title</span>)).toBeUndefined();
  });
});

describe("details toolbar actions", () => {
  let di: DiContainer;
  let render: DiRender;
  let user: UserEvent;
  let preferences: UserPreferencesState;

  beforeEach(() => {
    di = getDiForUnitTesting();
    di.override(hostedClusterIdInjectable, () => "some-cluster-id");
    di.override(directoryForUserDataInjectable, () => "/some-directory-for-user-data");
    di.override(directoryForTempInjectable, () => "/some-directory-for-temp");
    di.inject(clustersStateInjectable).set(
      "some-cluster-id",
      new Cluster({ id: "some-cluster-id", contextName: "ctx", kubeConfigPath: "/kubeconfig" }),
    );
    di.override(activeEntityIdInjectable, () => computed(() => "some-cluster-id"));
    di.override(apiManagerInjectable, () => ({ getStore: () => undefined }) as unknown as ApiManager);

    runInAction(() => {
      di.register(menuItem("Shell", 1), menuItem("Logs", 2));
    });

    preferences = di.inject(userPreferencesStateInjectable);
    render = renderFor(di);
    user = userEvent.setup();
  });

  it("shows every action in the toolbar by default", () => {
    render(<KubeObjectMenu object={pod} toolbar={true} />);

    expect(screen.getByTestId("item-Shell")).toBeInTheDocument();
    expect(screen.getByTestId("item-Logs")).toBeInTheDocument();
  });

  it("moves a hidden action to the More actions menu", async () => {
    runInAction(() => preferences.hiddenToolbarActions.add("Pod/Shell"));
    render(<KubeObjectMenu object={pod} toolbar={true} />);

    expect(screen.queryByTestId("item-Shell")).not.toBeInTheDocument();
    expect(screen.getByTestId("item-Logs")).toBeInTheDocument();

    await user.click(screen.getByTestId("icon-for-more-actions-for-kube-object-menu-for-pod-uid"));

    expect(screen.getAllByTestId("item-Shell")).toHaveLength(1);
    expect(screen.getAllByTestId("item-Logs")).toHaveLength(1);
  });

  it("keeps a click in the More actions menu from reaching the window, where the drawer closes on it", async () => {
    const windowClick = vi.fn();

    window.addEventListener("click", windowClick);
    render(<KubeObjectMenu object={pod} toolbar={true} />);

    await user.click(screen.getByTestId("icon-for-more-actions-for-kube-object-menu-for-pod-uid"));
    windowClick.mockClear();
    await user.click(screen.getByTestId("customize-toolbar-for-pod-uid"));
    window.removeEventListener("click", windowClick);

    expect(windowClick).not.toHaveBeenCalled();
    expect(screen.getByTestId("customize-toolbar-dialog")).toBeInTheDocument();
  });

  it("hides and shows actions from the customize dialog", async () => {
    render(<KubeObjectMenu object={pod} toolbar={true} />);

    await user.click(screen.getByTestId("icon-for-more-actions-for-kube-object-menu-for-pod-uid"));
    await user.click(screen.getByTestId("customize-toolbar-for-pod-uid"));

    const actions = screen.getByTestId("customize-toolbar-actions");
    const logs = within(actions).getByLabelText("Logs");

    expect(within(actions).getByLabelText("Shell")).toBeChecked();
    expect(logs).toBeChecked();

    await user.click(logs);

    expect([...preferences.hiddenToolbarActions]).toEqual(["Pod/Logs"]);
    expect(within(actions).getByLabelText("Logs")).not.toBeChecked();

    await user.click(screen.getByTestId("customize-toolbar-show-all"));

    expect(preferences.hiddenToolbarActions.size).toBe(0);
  });
});
