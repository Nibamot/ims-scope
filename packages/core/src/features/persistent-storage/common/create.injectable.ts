/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Copyright (c) OpenLens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { nextTick } from "node:process";
import { loggerInjectionToken } from "@nibamot/logger";
import { enlistMessageChannelListenerInjectionToken, sendMessageToChannelInjectionToken } from "@nibamot/messaging";
import { disposer, isPromiseLike } from "@nibamot/utilities";
import { getInjectable } from "@ogre-tools/injectable";
import { isEqual, kebabCase } from "es-toolkit";
import { reaction } from "mobx";
import directoryForUserDataInjectable from "../../../common/app-paths/directory-for-user-data/directory-for-user-data.injectable";
import getConfigurationFileModelInjectable from "../../../common/get-configuration-file-model/get-configuration-file-model.injectable";
import getBasenameOfPathInjectable from "../../../common/path/get-basename.injectable";
import { persistentStorageIpcChannelPrefixesInjectionToken } from "./channel-prefix";
import { shouldPersistentStorageDisableSyncInIpcListenerInjectionToken } from "./disable-sync";
import { recoverCorruptedPersistentStorageFileInjectionToken } from "./recover-corrupted-file";
import { persistStateToConfigInjectionToken } from "./save-to-file";

import type { MessageChannel } from "@nibamot/messaging";

import type Config from "conf";
import type { Options } from "conf";
import type { IEqualsComparer } from "mobx";

import type { Migrations } from "./migrations.injectable";

export interface PersistentStorage {
  /**
   * This method does the initial synchronous load from disk and then starts writing the state
   * back to disk whenever it changes.
   */
  loadAndStartSyncing: () => void;
}

export interface PersistentStorageParams<T extends object = any>
  extends Omit<Options<T & Record<string, unknown>>, "migrations"> {
  readonly syncOptions?: {
    readonly fireImmediately?: boolean;
    equals?: IEqualsComparer<T>;
  };
  readonly configName: string;
  readonly migrations?: Migrations;

  /**
   * fromStore is called internally when a child class syncs with the file
   * system.
   *
   * Note: This function **must** be synchronous.
   *
   * @param data the parsed information read from the stored JSON file
   */
  fromStore(data: Partial<T>): void;

  /**
   * toJSON is called when syncing the store to the filesystem. It should
   * produce a JSON serializable object representation of the current state.
   *
   * It is recommended that a round trip is valid. Namely, calling
   * `this.fromStore(this.toJSON())` shouldn't change the state.
   */
  toJSON(): T;
}

export interface PersistentStorageOptions {
  /**
   * Whether to move a file that is not valid JSON aside before opening the
   * store. Core stores use this so one damaged file cannot abort startup;
   * extension stores keep conf's failure behavior.
   */
  readonly recoverCorruptedFile?: boolean;
}

export type CreatePersistentStorage = <T extends object>(
  params: PersistentStorageParams<T>,
  options?: PersistentStorageOptions,
) => PersistentStorage;

const createPersistentStorageInjectable = getInjectable({
  id: "create-persistent-storage",
  instantiate: (di): CreatePersistentStorage => {
    const directoryForUserData = di.inject(directoryForUserDataInjectable);
    const getConfigurationFileModel = di.inject(getConfigurationFileModelInjectable);
    const logger = di.inject(loggerInjectionToken);
    const getBasenameOfPath = di.inject(getBasenameOfPathInjectable);
    const ipcChannelPrefixes = di.inject(persistentStorageIpcChannelPrefixesInjectionToken);
    const persistStateToConfig = di.inject(persistStateToConfigInjectionToken);
    const enlistMessageChannelListener = di.inject(enlistMessageChannelListenerInjectionToken);
    const shouldDisableSyncInListener = di.inject(shouldPersistentStorageDisableSyncInIpcListenerInjectionToken);
    const sendMessageToChannel = di.inject(sendMessageToChannelInjectionToken);
    const recoverCorruptedFile = di.inject(recoverCorruptedPersistentStorageFileInjectionToken);

    return <T extends object>(rawParams: PersistentStorageParams<T>, options: PersistentStorageOptions = {}) => {
      const { fromStore, toJSON, syncOptions, migrations, cwd = directoryForUserData, ...params } = rawParams;
      const displayName = kebabCase(params.configName).toUpperCase();

      const loadAndStartSyncing = () => {
        logger.info(`[${displayName}]: LOADING ...`);

        if (options.recoverCorruptedFile) {
          const recovery = recoverCorruptedFile({ cwd, ...params });

          if (recovery && "backupPath" in recovery) {
            logger.warn(
              `[${displayName}]: corrupted configuration file ${recovery.filePath} was moved to ${recovery.backupPath}; loading defaults`,
            );
          } else if (recovery) {
            logger.error(
              `[${displayName}]: corrupted configuration file ${recovery.filePath} could not be moved aside`,
              recovery.error,
            );
          }
        }

        const config = getConfigurationFileModel<T & Record<string, unknown>>({
          projectName: "lens",
          cwd,
          migrations: migrations as Options<T & Record<string, unknown>>["migrations"],
          ...params,
        }) as Config<T>;

        const res = fromStore(config.store);

        if (isPromiseLike(res)) {
          logger.error(
            `${displayName} extends BaseStore<T>'s fromStore method returns a Promise or promise-like object. This is an error and must be fixed.`,
          );
        }

        logger.info(`[${displayName}]: LOADED from ${config.path}`);

        const syncDisposers = disposer();
        const sendChannel: MessageChannel<T> = {
          id: `${ipcChannelPrefixes.remote}:${config.path}`,
        };
        const receiveChannel: MessageChannel<T> = {
          id: `${ipcChannelPrefixes.local}:${config.path}`,
        };
        const name = getBasenameOfPath(config.path);

        const disableSync = () => syncDisposers();
        const enableSync = () => {
          syncDisposers.push(
            reaction(
              () => toJSON(),
              (model) => {
                persistStateToConfig(config, model);
                sendMessageToChannel(sendChannel, model);
              },
              syncOptions,
            ),
            enlistMessageChannelListener({
              id: "persistent-storage-sync",
              channel: receiveChannel,
              handler: (model) => {
                logger.silly(`[${displayName}]: syncing ${name}`, { model });

                if (shouldDisableSyncInListener) {
                  disableSync();
                }

                // todo: use "resourceVersion" if merge required (to avoid equality checks => better performance)
                if (!isEqual(toJSON(), model)) {
                  fromStore(model);
                }

                if (shouldDisableSyncInListener) {
                  nextTick(() => {
                    enableSync();
                  });
                }
              },
            }),
          );
        };

        enableSync();
      };

      return {
        loadAndStartSyncing,
      };
    };
  },
});

export default createPersistentStorageInjectable;
