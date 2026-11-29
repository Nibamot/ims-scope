/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Copyright (c) OpenLens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { defaultEditorFontFamily, defaultFontSize, defaultTerminalFontFamily } from "../../../common/vars";

import type { editor } from "monaco-editor";

import type { PreferenceDescriptors } from "./preference-descriptors.injectable";

export interface KubeconfigSyncEntry extends KubeconfigSyncValue {
  filePath: string;
}

export interface KubeconfigSyncValue {}

/**
 * A stable key identifying one cluster entry within a synced kubeconfig, used
 * to record that the entry should be excluded from the catalog without
 * modifying the kubeconfig file itself.
 */
export function getExcludedKubeconfigClusterKey(kubeconfigPath: string, contextName: string): string {
  return JSON.stringify([kubeconfigPath, contextName]);
}
export interface TerminalConfig {
  fontSize: number;
  fontFamily: string;
}

export interface LogViewerPreferences {
  showTimestamps: boolean;
  showWordWrap: boolean;
}

export const defaultLogViewerPreferences: LogViewerPreferences = {
  showTimestamps: false,
  showWordWrap: true,
};

export const defaultTerminalConfig: TerminalConfig = {
  fontSize: defaultFontSize,
  fontFamily: defaultTerminalFontFamily,
};

export interface BaseEditorConfiguration
  extends Required<
    Pick<editor.IStandaloneEditorConstructionOptions, "minimap" | "tabSize" | "fontSize" | "fontFamily">
  > {
  lineNumbers: NonNullable<
    Exclude<editor.IStandaloneEditorConstructionOptions["lineNumbers"], (...args: any[]) => void>
  >;
}

export type EditorConfiguration = Required<BaseEditorConfiguration>;

export const defaultEditorConfig: EditorConfiguration = {
  tabSize: 2,
  lineNumbers: "on",
  fontSize: defaultFontSize,
  fontFamily: defaultEditorFontFamily,
  minimap: {
    enabled: true,
    side: "right",
  },
};

export type StoreType<P> = P extends PreferenceDescription<unknown, infer Store> ? Store : never;

export interface PreferenceDescription<T, R = T> {
  fromStore(val: T | undefined): R;
  toStore(val: R): T | undefined;
}

export const getPreferenceDescriptor = <T, R = T>(desc: PreferenceDescription<T, R>) => desc;

export interface DownloadMirror {
  url: string;
  label: string;
  platforms: Set<NodeJS.Platform>;
}

export const defaultPackageMirror = "default";
export const customPackageMirror = "custom";

const defaultDownloadMirrorData: DownloadMirror = {
  url: "https://dl.k8s.io/release",
  label: "Default (Google)",
  platforms: new Set(["darwin", "win32", "linux"]),
};

const customPackageMirrorData: DownloadMirror = {
  url: "",
  label: "Custom",
  platforms: new Set(["darwin", "win32", "linux"]),
};

export const packageMirrors = new Map<string, DownloadMirror>([
  [defaultPackageMirror, defaultDownloadMirrorData],
  [customPackageMirror, customPackageMirrorData],
]);

export type ExtensionRegistryLocation = "default" | "npmrc" | "custom";

export type ExtensionRegistry =
  | {
      location: "default" | "npmrc";
      customUrl?: undefined;
    }
  | {
      location: "custom";
      customUrl: string;
    };

export type ClusterPageMenuOrder = {
  [key: string]: number;
};

export const defaultExtensionRegistryUrlLocation = "default";
export const defaultExtensionRegistryUrl = "https://registry.npmjs.org";

type PreferencesModelType<field extends keyof PreferenceDescriptors> =
  PreferenceDescriptors[field] extends PreferenceDescription<infer T, any> ? T : never;
type UserStoreModelType<field extends keyof PreferenceDescriptors> =
  PreferenceDescriptors[field] extends PreferenceDescription<any, infer T> ? T : never;

export type UserStoreFlatModel = {
  [field in keyof PreferenceDescriptors]: UserStoreModelType<field>;
};

export type UserPreferencesModel = {
  [field in keyof PreferenceDescriptors]?: PreferencesModelType<field>;
};

/**
 * The variant of the theme: the one the operating system uses, or a fixed one.
 */
export type ThemeVariantPreference = "system" | "dark" | "light";

/**
 * The variant of the terminal theme, when the terminal does not match the theme of the application.
 */
export type TerminalThemeVariantPreference = "dark" | "light";
