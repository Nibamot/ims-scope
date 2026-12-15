/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Copyright (c) OpenLens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import type { DiContainer } from "@ogre-tools/injectable";
import "@testing-library/jest-dom/vitest";

import { Pod } from "@nibamot/kube-object";
import { podListLayoutColumnInjectionToken } from "@nibamot/list-layout";
import { act } from "@testing-library/react";
import { observable, runInAction } from "mobx";
import appPathsStateInjectable from "../../../common/app-paths/app-paths-state.injectable";
import directoryForKubeConfigsInjectable from "../../../common/app-paths/directory-for-kube-configs/directory-for-kube-configs.injectable";
import directoryForUserDataInjectable from "../../../common/app-paths/directory-for-user-data/directory-for-user-data.injectable";
import { Cluster } from "../../../common/cluster/cluster";
import isTableColumnHiddenInjectable from "../../../features/user-preferences/common/is-table-column-hidden.injectable";
import hostedClusterInjectable from "../../cluster-frame-context/hosted-cluster.injectable";
import { getDiForUnitTesting } from "../../getDiForUnitTesting";
import watchReconnectInjectable from "../../k8s/watch-reconnect/watch-reconnect.injectable";
import subscribeStoresInjectable from "../../kube-watch-api/subscribe-stores.injectable";
import storesAndApisCanBeCreatedInjectable from "../../stores-apis-can-be-created.injectable";
import kubeSelectedUrlParamInjectable from "../kube-detail-params/kube-selected-url.injectable";
import toggleKubeDetailsPaneInjectable from "../kube-detail-params/toggle-details.injectable";
import { renderFor } from "../test-utils/renderFor";
import podStoreInjectable from "../workloads-pods/store.injectable";
import { KubeObjectListLayout } from "./index";

import type { RenderResult } from "@testing-library/react";
import type { IObservableValue } from "mobx";

import type { DiRender } from "../test-utils/renderFor";
import type { PodStore } from "../workloads-pods/store";

describe("kube-object-list-layout", () => {
  let unreachable: IObservableValue<boolean>;
  let di: DiContainer;
  let render: DiRender;
  let podStore: PodStore;

  beforeEach(() => {
    di = getDiForUnitTesting();

    di.override(directoryForUserDataInjectable, () => "/some-user-store-path");
    di.override(directoryForKubeConfigsInjectable, () => "/some-kube-configs");
    di.override(storesAndApisCanBeCreatedInjectable, () => true);
    di.override(isTableColumnHiddenInjectable, () => () => false);

    di.override(
      hostedClusterInjectable,
      () =>
        new Cluster({
          contextName: "some-context-name",
          id: "some-cluster-id",
          kubeConfigPath: "/some-path-to-a-kubeconfig",
        }),
    );

    render = renderFor(di);

    di.override(subscribeStoresInjectable, () => vi.fn().mockImplementation(() => vi.fn()));
    di.override(kubeSelectedUrlParamInjectable, () => ({
      get: () => "path",
    }));
    di.override(toggleKubeDetailsPaneInjectable, () => null);
    di.override(appPathsStateInjectable, () => ({
      get: () => ({}),
    }));

    unreachable = observable.box(false);
    di.override(watchReconnectInjectable, () => ({
      schedule: () => () => {},
      connected: () => {},
      wake: () => {},
      get isClusterUnreachable() {
        return unreachable.get();
      },
    }));

    podStore = di.inject(podStoreInjectable);
  });

  describe("given pod store", () => {
    let result: RenderResult;

    it("renders", () => {
      result = render(
        <div>
          <KubeObjectListLayout
            className="Pods"
            store={podStore}
            tableId="workloads_pods"
            isConfigurable
            renderHeaderTitle="Pods"
            renderTableContents={(pod) => [<div key={pod.getName()}>{pod.getName()}</div>]}
            columns={di.injectMany(podListLayoutColumnInjectionToken)}
          />
        </div>,
      );

      expect(result.baseElement).toMatchSnapshot();
    });

    describe("given resourcename", () => {
      it("uses resourcename in search placeholder", () => {
        result = render(
          <div>
            <KubeObjectListLayout
              className="Pods"
              store={podStore}
              tableId="workloads_pods"
              isConfigurable
              renderHeaderTitle="Pods"
              renderTableContents={(pod) => [<div key={pod.getName()}>{pod.getName()}</div>]}
              resourceName="My Custom Items"
              searchFilters={[() => null]}
            />
          </div>,
        );

        expect(result.getByPlaceholderText("Search My Custom Items...")).toBeInTheDocument();
      });
    });

    describe("given the details of a pod open before the store loads", () => {
      const pods = Array.from(
        { length: 100 },
        (_, index) =>
          new Pod({
            apiVersion: "v1",
            kind: "Pod",
            metadata: {
              name: `pod-${String(index).padStart(3, "0")}`,
              namespace: "default",
              uid: `uid-${index}`,
              resourceVersion: "1",
              selfLink: `/pods/pod-${index}`,
            },
          }),
      );
      let result: RenderResult;

      // The drawer loads the open object on its own, so the store holds it alone until the list loads.
      beforeEach(() => {
        // jsdom has no scrollTo. Without it react-window only pretends to scroll, and forgets that on
        // the next render, whereas in the app the list keeps its scroll position.
        HTMLElement.prototype.scrollTo = function (this: HTMLElement, options?: ScrollToOptions | number) {
          if (typeof options === "object") {
            this.scrollTop = options.top ?? this.scrollTop;
            this.dispatchEvent(new Event("scroll"));
          }
        } as typeof HTMLElement.prototype.scrollTo;

        di.override(kubeSelectedUrlParamInjectable, () => ({ get: () => "/pods/pod-80" }));
        runInAction(() => {
          podStore.isLoaded = false;
          podStore.items.replace([pods[80]]);
        });
        result = render(
          <KubeObjectListLayout
            className="Pods"
            store={podStore}
            items={podStore.items}
            renderHeaderTitle="Pods"
            tableProps={{ virtualHeight: 200 }}
            renderTableContents={(pod) => [
              <span key="pod" data-testid="pod">
                {pod.getName()}
              </span>,
            ]}
          />,
        );
      });

      afterEach(() => {
        Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
      });

      it("scrolls to the pod once the store has loaded", () => {
        act(() =>
          runInAction(() => {
            podStore.items.replace(pods);
            podStore.isLoaded = true;
          }),
        );

        expect(result.queryAllByTestId("pod").map((cell) => cell.textContent)).toContain("pod-080");
      });
    });

    describe("given the cluster does not answer", () => {
      const renderPods = () =>
        render(
          <div>
            <KubeObjectListLayout
              className="Pods"
              store={podStore}
              tableId="workloads_pods"
              renderHeaderTitle="Pods"
              renderTableContents={(pod) => [<div key={pod.getName()}>{pod.getName()}</div>]}
            />
          </div>,
        );

      it("shows that the list may be out of date, and hides it once the cluster answers", () => {
        runInAction(() => unreachable.set(true));
        result = renderPods();

        expect(result.getByTestId("kube-object-list-layout-cluster-unreachable")).toBeInTheDocument();

        act(() => runInAction(() => unreachable.set(false)));

        expect(result.queryByTestId("kube-object-list-layout-cluster-unreachable")).not.toBeInTheDocument();
      });
    });
  });
});
