/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import {
  buildSniffContainer,
  buildTcpdumpArgs,
  buildWiresharkArgs,
  classifySniffContainer,
  pcapBytesPerPod,
  pcapFileName,
  sniffContainerScript,
  tsharkCandidates,
  wiresharkCandidates,
  wiresharkToolCandidates,
} from "./pod-sniff-session";

import type { V1Pod } from "@kubernetes/client-node";

import type { PodSniffSpec } from "../../../common/terminal/pod-sniff";

const spec: PodSniffSpec = {
  namespace: "team-a",
  pod: "api-7d9f8-abcde",
  image: "docker.io/nicolaka/netshoot:latest",
  interface: "eth0",
  durationMinutes: 15,
  expiresAt: 1_900_000_000_000,
};

describe("Wireshark", () => {
  it("reads the capture from stdin with the pod in the window title", () => {
    expect(buildWiresharkArgs({ ...spec, interface: "any" })).toEqual([
      "-k",
      "-i",
      "-",
      "-o",
      `gui.window_title:${spec.namespace}/${spec.pod}`,
    ]);
  });

  it("names an interface other than any in the title", () => {
    expect(buildWiresharkArgs({ ...spec, interface: "eth0" }).at(-1)).toBe(
      `gui.window_title:${spec.namespace}/${spec.pod} (eth0)`,
    );
  });
});

describe("capture container", () => {
  const container = buildSniffContainer("ims-sniff-abc12345", spec, spec.expiresAt - 15 * 60 * 1000);

  it("lives exactly as long as the capture may, in a shell that Stop can end", () => {
    expect(container.command).toEqual(["sh", "-c", sniffContainerScript, "ims-sniff", String(15 * 60)]);
    expect(sniffContainerScript).toContain('trap "exit 0" HUP');
  });

  it("lives until the capture's end time when added later, not for its whole duration again", () => {
    expect(buildSniffContainer("x", spec, spec.expiresAt - 90_500).command?.at(-1)).toBe("91");
    expect(buildSniffContainer("x", spec, spec.expiresAt + 5_000).command?.at(-1)).toBe("1");
  });

  it("runs as root without adding any capability", () => {
    expect(container.securityContext).toEqual({ runAsUser: 0, runAsNonRoot: false });
    expect(container.securityContext?.capabilities).toBeUndefined();
    expect(container.securityContext?.privileged).toBeUndefined();
  });

  it("uses the chosen image and name", () => {
    expect(container).toMatchObject({ name: "ims-sniff-abc12345", image: "docker.io/nicolaka/netshoot:latest" });
  });
});

describe("tcpdump arguments", () => {
  it("streams pcap on stdout, packet by packet, from the chosen interface", () => {
    expect(buildTcpdumpArgs(spec)).toEqual(["-U", "-w", "-", "-i", "eth0"]);
  });

  it("passes the packet limit and the filter, the filter as one argument", () => {
    expect(buildTcpdumpArgs({ ...spec, packetLimit: 100, filter: "port 443 and not host 10.0.0.1" })).toEqual([
      "-U",
      "-w",
      "-",
      "-i",
      "eth0",
      "-c",
      "100",
      "port 443 and not host 10.0.0.1",
    ]);
  });
});

describe("wiresharkCandidates", () => {
  it("looks in the application bundle first on macOS, then on the PATH", () => {
    expect(wiresharkCandidates("darwin", "/opt/homebrew/bin:/usr/bin")).toEqual([
      "/Applications/Wireshark.app/Contents/MacOS/Wireshark",
      "/opt/homebrew/bin/wireshark",
      "/usr/bin/wireshark",
    ]);
  });

  it("looks on the PATH first on Linux", () => {
    expect(wiresharkCandidates("linux", "/home/me/bin")).toEqual([
      "/home/me/bin/wireshark",
      "/usr/bin/wireshark",
      "/usr/local/bin/wireshark",
    ]);
  });

  it("looks in Program Files first on Windows, then on the PATH", () => {
    expect(wiresharkCandidates("win32", "C:\\Tools;D:\\Bin")).toEqual([
      "C:\\Program Files\\Wireshark\\Wireshark.exe",
      "C:\\Tools\\Wireshark.exe",
      "D:\\Bin\\Wireshark.exe",
    ]);
  });

  it("copes with no PATH at all", () => {
    expect(wiresharkCandidates("darwin", undefined)).toEqual(["/Applications/Wireshark.app/Contents/MacOS/Wireshark"]);
  });
});

describe("tsharkCandidates", () => {
  it("looks where Wireshark puts it, then on the PATH", () => {
    expect(tsharkCandidates("darwin", "/opt/homebrew/bin")).toEqual([
      "/Applications/Wireshark.app/Contents/MacOS/tshark",
      "/opt/homebrew/bin/tshark",
    ]);
    expect(tsharkCandidates("win32", "C:\\Tools")).toEqual([
      "C:\\Program Files\\Wireshark\\tshark.exe",
      "C:\\Tools\\tshark.exe",
    ]);
    expect(tsharkCandidates("linux", "/home/me/bin")).toEqual([
      "/home/me/bin/tshark",
      "/usr/bin/tshark",
      "/usr/local/bin/tshark",
    ]);
  });

  it("looks only next to a Wireshark path the user gave", () => {
    expect(tsharkCandidates("darwin", "/usr/bin", "/Volumes/Tools/Wireshark.app/Contents/MacOS/Wireshark")).toEqual([
      "/Volumes/Tools/Wireshark.app/Contents/MacOS/tshark",
    ]);
    expect(tsharkCandidates("win32", undefined, "D:\\Wireshark\\Wireshark.exe")).toEqual(["D:\\Wireshark\\tshark.exe"]);
  });
});

describe("wiresharkToolCandidates", () => {
  it("finds mergecap where it finds tshark", () => {
    expect(wiresharkToolCandidates("mergecap", "darwin", "/opt/homebrew/bin")).toEqual([
      "/Applications/Wireshark.app/Contents/MacOS/mergecap",
      "/opt/homebrew/bin/mergecap",
    ]);
    expect(wiresharkToolCandidates("mergecap", "win32", undefined, "D:\\Wireshark\\Wireshark.exe")).toEqual([
      "D:\\Wireshark\\mergecap.exe",
    ]);
  });
});

describe("pcapFileName", () => {
  it("names the pod and the time, without characters file systems refuse", () => {
    expect(pcapFileName("api-7d9f8-abcde", new Date("2026-12-19T10:15:00.123Z"))).toBe(
      "api-7d9f8-abcde-2026-12-19T10-15-00.pcap",
    );
  });

  it("names a workload's merged capture as pcapng", () => {
    expect(pcapFileName("api", new Date("2026-12-19T10:15:00Z"), "pcapng")).toBe("api-2026-12-19T10-15-00.pcapng");
  });
});

describe("pcapBytesPerPod", () => {
  it("shares the packets kept out among the pods, so that more pods keep no more in all", () => {
    expect(pcapBytesPerPod(1)).toBe(64 * 1024 * 1024);
    expect(pcapBytesPerPod(4)).toBe(16 * 1024 * 1024);
    expect(pcapBytesPerPod(10) * 10).toBeLessThanOrEqual(64 * 1024 * 1024);
  });
});

describe("capture container state", () => {
  const pod = (state: object): V1Pod => ({
    status: {
      ephemeralContainerStatuses: [
        { name: "someone-else", image: "x", imageID: "", ready: false, restartCount: 0, state: { running: {} } },
        { name: "ims-sniff-abc12345", image: "x", imageID: "", ready: false, restartCount: 0, state },
      ],
    },
  });

  it("is ready once running, looking only at its own container", () => {
    expect(classifySniffContainer(pod({ running: {} }), "ims-sniff-abc12345")).toEqual({ state: "ready" });
    expect(
      classifySniffContainer(pod({ waiting: { reason: "PodInitializing" } }), "ims-sniff-abc12345"),
    ).toBeUndefined();
  });

  it("is not there yet before the kubelet reports it", () => {
    expect(classifySniffContainer({ status: {} }, "ims-sniff-abc12345")).toBeUndefined();
  });

  it("fails at once when the image cannot be pulled", () => {
    expect(
      classifySniffContainer(
        pod({ waiting: { reason: "ErrImagePull", message: "pull access denied" } }),
        "ims-sniff-abc12345",
      ),
    ).toEqual({ state: "failed", reason: "ErrImagePull: pull access denied" });
  });

  it("fails when the container stopped, for example on a pod that forbids root", () => {
    expect(classifySniffContainer(pod({ terminated: { reason: "Error", exitCode: 1 } }), "ims-sniff-abc12345")).toEqual(
      { state: "failed", reason: "Error (exit code 1)" },
    );
  });
});
