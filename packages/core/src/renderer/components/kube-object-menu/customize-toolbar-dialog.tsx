/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Button } from "@nibamot/button";
import { Checkbox } from "../checkbox";
import { Dialog } from "../dialog";
import { MenuItemFilterContext } from "../menu/menu-item-filter";
import { Wizard, WizardStep } from "../wizard";

import type { StrictReactNode } from "@nibamot/utilities";

export interface CustomizeToolbarDialogProps {
  isOpen: boolean;
  close: () => void;
  kind: string;
  isShown: (title: string) => boolean;
  setShown: (title: string, shown: boolean) => void;
  showAll: () => void;
  /** The menu items of the object, which render as a checkbox each here. */
  children: StrictReactNode;
}

/** Checkboxes for which actions of a kind stay in the details toolbar; the others go to its "More actions" menu. */
export const CustomizeToolbarDialog = ({
  isOpen,
  close,
  kind,
  isShown,
  setShown,
  showAll,
  children,
}: CustomizeToolbarDialogProps) => (
  <Dialog isOpen={isOpen} close={close} data-testid="customize-toolbar-dialog">
    {isOpen && (
      <Wizard header={<h5>Toolbar actions for {kind}</h5>} done={close}>
        <WizardStep
          contentClass="flex flex-col gap-3"
          nextLabel="Done"
          next={close}
          hideBackBtn
          moreButtons={<Button plain label="Show all" onClick={showAll} data-testid="customize-toolbar-show-all" />}
        >
          <p>
            Choose the actions to show in the toolbar of a {kind}'s details. The others move to the More actions menu at
            its end. The right-click menu keeps them all.
          </p>
          <ul className="flex flex-col gap-2" data-testid="customize-toolbar-actions">
            <MenuItemFilterContext.Provider
              value={(title) => (
                <li>
                  <Checkbox
                    label={title}
                    value={isShown(title)}
                    onChange={(shown) => setShown(title, shown)}
                    data-testid={`customize-toolbar-action-${title}`}
                  />
                </li>
              )}
            >
              {children}
            </MenuItemFilterContext.Provider>
          </ul>
        </WizardStep>
      </Wizard>
    )}
  </Dialog>
);
