import type os from "node:os";
import { describe, expect, it } from "vitest";
import {
  ROUGHDRAFT_BIND_HOST_ENV,
  ROUGHDRAFT_LOOPBACK_HOSTS,
  ROUGHDRAFT_PUBLIC_HOST_ENV,
  detectPrimaryLanIPv4,
  formatHostForUrl,
  hasNonLoopbackHost,
  isLoopbackHost,
  resolveBindHosts,
  resolvePublicHost,
} from "./network";

type Interfaces = ReturnType<typeof os.networkInterfaces>;

function iface(
  partial: Partial<NonNullable<Interfaces[string]>[number]>,
): NonNullable<Interfaces[string]>[number] {
  return {
    address: "0.0.0.0",
    netmask: "255.255.255.0",
    family: "IPv4",
    mac: "00:00:00:00:00:00",
    internal: false,
    cidr: null,
    ...partial,
  } as NonNullable<Interfaces[string]>[number];
}

describe("resolveBindHosts", () => {
  it("returns the default loopback list when the env var is unset", () => {
    expect(resolveBindHosts({})).toEqual(ROUGHDRAFT_LOOPBACK_HOSTS);
  });

  it("returns a single host when the env var names one host", () => {
    expect(resolveBindHosts({ [ROUGHDRAFT_BIND_HOST_ENV]: "0.0.0.0" })).toEqual(
      ["0.0.0.0"],
    );
  });

  it("returns multiple hosts from a comma-separated value", () => {
    expect(
      resolveBindHosts({ [ROUGHDRAFT_BIND_HOST_ENV]: "0.0.0.0,::" }),
    ).toEqual(["0.0.0.0", "::"]);
  });

  it("trims whitespace around comma-separated hosts", () => {
    expect(
      resolveBindHosts({
        [ROUGHDRAFT_BIND_HOST_ENV]: " 127.0.0.1 , ::1 ",
      }),
    ).toEqual(["127.0.0.1", "::1"]);
  });

  it("falls back to the loopback list when the env var is an empty string", () => {
    expect(resolveBindHosts({ [ROUGHDRAFT_BIND_HOST_ENV]: "" })).toEqual(
      ROUGHDRAFT_LOOPBACK_HOSTS,
    );
  });

  it("falls back to the loopback list when the env var is only commas and whitespace", () => {
    expect(resolveBindHosts({ [ROUGHDRAFT_BIND_HOST_ENV]: " , , " })).toEqual(
      ROUGHDRAFT_LOOPBACK_HOSTS,
    );
  });
});

describe("isLoopbackHost", () => {
  it("treats 127.0.0.1, ::1, and localhost as loopback", () => {
    expect(isLoopbackHost("127.0.0.1")).toBe(true);
    expect(isLoopbackHost("::1")).toBe(true);
    expect(isLoopbackHost("localhost")).toBe(true);
  });

  it("treats every 127.0.0.0/8 address as loopback", () => {
    expect(isLoopbackHost("127.0.0.2")).toBe(true);
    expect(isLoopbackHost("127.255.255.254")).toBe(true);
  });

  it("rejects 0.0.0.0 and routable IPs", () => {
    expect(isLoopbackHost("0.0.0.0")).toBe(false);
    expect(isLoopbackHost("100.73.51.106")).toBe(false);
    expect(isLoopbackHost("192.168.1.1")).toBe(false);
  });
});

describe("hasNonLoopbackHost", () => {
  it("returns false for the default loopback list", () => {
    expect(hasNonLoopbackHost(ROUGHDRAFT_LOOPBACK_HOSTS)).toBe(false);
  });

  it("returns true when any host is non-loopback", () => {
    expect(hasNonLoopbackHost(["127.0.0.1", "0.0.0.0"])).toBe(true);
    expect(hasNonLoopbackHost(["100.73.51.106"])).toBe(true);
  });
});

describe("detectPrimaryLanIPv4", () => {
  it("returns the non-internal IPv4 address, skipping loopback and IPv6", () => {
    const detected = detectPrimaryLanIPv4({
      lo: [iface({ address: "127.0.0.1", internal: true })],
      eth0: [
        iface({ address: "fe80::1", family: "IPv6" }),
        iface({ address: "192.168.1.42" }),
      ],
    });
    expect(detected).toBe("192.168.1.42");
  });

  it("prefers a private-range address over other non-internal IPv4", () => {
    const detected = detectPrimaryLanIPv4({
      tailscale0: [iface({ address: "100.73.51.106" })],
      eth0: [iface({ address: "192.168.1.42" })],
    });
    expect(detected).toBe("192.168.1.42");
  });

  it("falls back to the first non-internal IPv4 when none is private", () => {
    const detected = detectPrimaryLanIPv4({
      tailscale0: [iface({ address: "100.73.51.106" })],
    });
    expect(detected).toBe("100.73.51.106");
  });

  it("accepts the numeric family shape some Node releases report", () => {
    const detected = detectPrimaryLanIPv4({
      eth0: [iface({ address: "10.0.0.5", family: 4 as unknown as "IPv4" })],
    });
    expect(detected).toBe("10.0.0.5");
  });

  it("returns null when there is no non-internal IPv4", () => {
    expect(
      detectPrimaryLanIPv4({
        lo: [iface({ address: "127.0.0.1", internal: true })],
      }),
    ).toBeNull();
  });
});

describe("resolvePublicHost", () => {
  it("returns localhost for a loopback-only bind", () => {
    expect(
      resolvePublicHost({}, ROUGHDRAFT_LOOPBACK_HOSTS, () => "1.2.3.4"),
    ).toBe("localhost");
  });

  it("returns the detected LAN IP when bound to a non-loopback host", () => {
    expect(resolvePublicHost({}, ["0.0.0.0"], () => "192.168.1.42")).toBe(
      "192.168.1.42",
    );
  });

  it("falls back to localhost when detection finds nothing", () => {
    expect(resolvePublicHost({}, ["0.0.0.0"], () => null)).toBe("localhost");
  });

  it("honors the ROUGHDRAFT_PUBLIC_HOST override regardless of bind/detection", () => {
    expect(
      resolvePublicHost(
        { [ROUGHDRAFT_PUBLIC_HOST_ENV]: "draft.lan" },
        ["0.0.0.0"],
        () => "192.168.1.42",
      ),
    ).toBe("draft.lan");
    expect(
      resolvePublicHost(
        { [ROUGHDRAFT_PUBLIC_HOST_ENV]: "draft.lan" },
        ROUGHDRAFT_LOOPBACK_HOSTS,
        () => null,
      ),
    ).toBe("draft.lan");
  });
});

describe("formatHostForUrl", () => {
  it("leaves hostnames and IPv4 addresses untouched", () => {
    expect(formatHostForUrl("192.168.1.42")).toBe("192.168.1.42");
    expect(formatHostForUrl("draft.lan")).toBe("draft.lan");
  });

  it("brackets bare IPv6 addresses", () => {
    expect(formatHostForUrl("::1")).toBe("[::1]");
    expect(formatHostForUrl("fe80::1")).toBe("[fe80::1]");
  });

  it("does not double-bracket an already-bracketed IPv6 address", () => {
    expect(formatHostForUrl("[::1]")).toBe("[::1]");
  });
});
