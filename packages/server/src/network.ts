import os from "node:os";

export { ROUGHDRAFT_DEFAULT_PORT } from "../defaults.mjs";
export const ROUGHDRAFT_BIND_HOST = "127.0.0.1";
export const ROUGHDRAFT_LOOPBACK_HOSTS = ["127.0.0.1", "::1"] as const;
export const ROUGHDRAFT_PUBLIC_HOST = "localhost";

export const ROUGHDRAFT_BIND_HOST_ENV = "ROUGHDRAFT_BIND_HOST";
export const ROUGHDRAFT_PUBLIC_HOST_ENV = "ROUGHDRAFT_PUBLIC_HOST";

const LOOPBACK_HOST_NAMES = new Set<string>([
  ...ROUGHDRAFT_LOOPBACK_HOSTS,
  "localhost",
]);

export function resolveBindHosts(
  env: NodeJS.ProcessEnv = process.env,
): readonly string[] {
  const raw = env[ROUGHDRAFT_BIND_HOST_ENV];

  if (raw === undefined) {
    return ROUGHDRAFT_LOOPBACK_HOSTS;
  }

  const hosts = raw
    .split(",")
    .map((host) => host.trim())
    .filter((host) => host.length > 0);

  if (hosts.length === 0) {
    return ROUGHDRAFT_LOOPBACK_HOSTS;
  }

  return hosts;
}

export function isLoopbackHost(host: string): boolean {
  if (LOOPBACK_HOST_NAMES.has(host)) return true;
  // Any address in 127.0.0.0/8 is loopback (RFC 5735).
  if (host.startsWith("127.")) return true;
  return false;
}

export function hasNonLoopbackHost(hosts: readonly string[]): boolean {
  return hosts.some((host) => !isLoopbackHost(host));
}

type NetworkInterfaceMap = ReturnType<typeof os.networkInterfaces>;

function isIPv4Family(family: string | number): boolean {
  // Node has reported `family` as both the string "IPv4" and the number 4
  // across releases; accept either.
  return family === "IPv4" || family === 4;
}

function isPrivateIPv4(address: string): boolean {
  if (address.startsWith("192.168.")) return true;
  if (address.startsWith("10.")) return true;
  const match = address.match(/^172\.(\d+)\./);
  if (match) {
    const secondOctet = Number(match[1]);
    return secondOctet >= 16 && secondOctet <= 31;
  }
  return false;
}

/**
 * Best-effort detection of the machine's primary LAN IPv4 address, used to
 * print a shareable review URL when bound to a non-loopback host. Skips
 * internal/loopback addresses and IPv6, and prefers a private-range address
 * (the LAN) over any other non-internal IPv4. Returns null when none is found.
 */
export function detectPrimaryLanIPv4(
  interfaces: NetworkInterfaceMap = os.networkInterfaces(),
): string | null {
  const candidates: string[] = [];
  for (const infos of Object.values(interfaces)) {
    if (!infos) continue;
    for (const info of infos) {
      if (!isIPv4Family(info.family)) continue;
      if (info.internal) continue;
      candidates.push(info.address);
    }
  }
  if (candidates.length === 0) return null;
  return candidates.find(isPrivateIPv4) ?? candidates[0] ?? null;
}

/**
 * Resolve the host to advertise in user-facing URLs. An explicit
 * ROUGHDRAFT_PUBLIC_HOST override always wins; otherwise, when bound to a
 * non-loopback host, fall back to the detected LAN IPv4; otherwise localhost.
 */
export function resolvePublicHost(
  env: NodeJS.ProcessEnv = process.env,
  bindHosts: readonly string[] = resolveBindHosts(env),
  detect: () => string | null = detectPrimaryLanIPv4,
): string {
  const override = env[ROUGHDRAFT_PUBLIC_HOST_ENV]?.trim();
  if (override) return override;
  if (hasNonLoopbackHost(bindHosts)) {
    const detected = detect();
    if (detected) return detected;
  }
  return ROUGHDRAFT_PUBLIC_HOST;
}

/** Wrap bare IPv6 hosts in brackets for use in a URL authority. */
export function formatHostForUrl(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}
