/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import binaryNameInjectable from "../../common/utils/binary-name.injectable";
import isWindowsInjectable from "../../common/vars/is-windows.injectable";
import imsScopeK8sProxyPathInjectable from "./ims-scope-k8s-proxy-path.injectable";

/**
 * The `command` of the credential plugin in the proxy kubeconfig.
 *
 * On Windows it is the bare file name, found on `PATH`, because a kubectl in
 * WSL reads the same kubeconfig: it cannot run a `C:\` path, but it runs a
 * Windows `.exe` it finds on the `PATH` WSL appends from Windows. The name keeps
 * its `.exe`, as the Linux lookup needs the exact file name. The bundled
 * binaries directory is appended to `PATH` for that (see
 * `setup-lens-proxy-credential-env`).
 *
 * Elsewhere it is the absolute path, which nothing on `PATH` can shadow.
 */
const imsScopeK8sProxyCredentialCommandInjectable = getInjectable({
  id: "ims-scope-k8s-proxy-credential-command",
  instantiate: (di) =>
    di.inject(isWindowsInjectable)
      ? di.inject(binaryNameInjectable, "ims-scope-k8s-proxy")
      : di.inject(imsScopeK8sProxyPathInjectable),
});

export default imsScopeK8sProxyCredentialCommandInjectable;
