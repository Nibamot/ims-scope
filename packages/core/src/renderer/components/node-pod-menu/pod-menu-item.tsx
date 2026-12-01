/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Icon } from "@nibamot/icon";
import React from "react";
import { findOptimalDefaultContainer, getAnnotatedDefaultContainerName } from "../dock/logs/default-container-helper";
import { MenuItem, SubMenu } from "../menu";
import { StatusBrick } from "../status-brick";
import { containerStatusClassName } from "../workloads-pods/container-status-class-name";

import type {
  Container,
  ContainerWithType,
  EphemeralContainerWithType,
  PodContainerStatus,
} from "@nibamot/kube-object";

export interface NodePodMenuItemProps {
  material?: string;
  svg?: string;
  title: string;
  tooltip: string;
  toolbar: boolean;
  annotations: string[];
  containers: (ContainerWithType | EphemeralContainerWithType)[];
  statuses: PodContainerStatus[];
  onMenuItemClick: (container: Container) => any;
}

const PodMenuItem: React.FC<NodePodMenuItemProps> = (props) => {
  const { material, svg, title, tooltip, toolbar, annotations, containers, statuses, onMenuItemClick } = props;

  if (!containers || !containers.length) return null;

  const annotatedDefault = getAnnotatedDefaultContainerName(annotations);

  return (
    <>
      <MenuItem
        onClick={(evt) => {
          // Prevent parent menu-item click without preventing submenu auto-close.
          evt.stopPropagation();
          onMenuItemClick(findOptimalDefaultContainer(containers, annotations));
        }}
      >
        <Icon material={material} svg={svg} interactive={toolbar} tooltip={toolbar && tooltip} />
        <span className="title">{title}</span>
        <Icon className="arrow" material="keyboard_arrow_right" />
        <SubMenu>
          {containers.map((container) => {
            const { name } = container;
            const status = statuses.find((status) => status.name === name);
            const brick = status ? <StatusBrick className={containerStatusClassName(container, status)} /> : null;

            return (
              <MenuItem
                key={name}
                onClick={(evt) => {
                  evt.stopPropagation();
                  onMenuItemClick(container);
                }}
                className="flex items-center"
              >
                {brick}
                <span>{name}</span>
                {name === annotatedDefault && (
                  <span className="ml-2 opacity-60" data-testid={`default-container-${name}`}>
                    default
                  </span>
                )}
              </MenuItem>
            );
          })}
        </SubMenu>
      </MenuItem>
    </>
  );
};

export default PodMenuItem;
