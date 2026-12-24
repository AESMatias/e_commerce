import { createHmac, randomUUID } from "node:crypto";
import { isIPv6 } from "node:net";
import { NETWORK_LIMIT, PROXY_LIMIT, VISITOR_LIMIT } from "./limits";

export const VISITOR_COOKIE = "advisor";

export type Visitor = {
  /** Counters this question adds to, each with its own daily limit */
  keys: string[];
  limits: number[];
  /** Set when the browser has no cookie yet */
  newCookie: string | null;
};

/** Expands an IPv6 address and keeps its first groups; providers hand out whole blocks. */
function prefix6(ip: string, groups: number): string {
  const [head = "", tail] = ip.toLowerCase().split("%")[0]!.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const zeros = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length);
  return [...left, ...Array<string>(zeros).fill("0"), ...right]
    .slice(0, groups)
    .map((group) => group.replace(/^0+(?=.)/, ""))
    .join(":");
}

function addressKeys(rawIp: string): { address: string; network: string } {
  const ip = rawIp.replace(/^::ffff:(?=\d+\.)/i, "");
  if (isIPv6(ip)) return { address: prefix6(ip, 4), network: prefix6(ip, 3) };
  return { address: ip, network: ip.split(".").slice(0, 3).join(".") };
}

function offsetOf(timeZone: string, now: Date): number | null {
  try {
    const name = new Intl.DateTimeFormat("en", { timeZone, timeZoneName: "longOffset" })
      .formatToParts(now)
      .find((part) => part.type === "timeZoneName")?.value;
    const match = /GMT(?:([+-])(\d{2}):(\d{2}))?/.exec(name ?? "");
    if (!match) return null;
    return (match[1] === "-" ? -1 : 1) * (Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0));
  } catch {
    return null;
  }
}

function readCookie(request: Request): string | null {
  const match = new RegExp(`(?:^|;\\s*)${VISITOR_COOKIE}=([0-9a-f-]{36})(?:;|$)`).exec(
    request.headers.get("cookie") ?? "",
  );
  return match?.[1] ?? null;
}

/**
 * Who is asking, from three independent angles: address, machine and cookie.
 * Any of them reaching its limit is enough, so a new proxy or a private window
 * alone does not start the count again. Only keyed hashes that change every
 * day are stored.
 */
export function identifyVisitor(request: Request, ip: string, secret: string, now = new Date()): Visitor {
  const day = now.toISOString().slice(0, 10);
  const key = (kind: string, value: string) =>
    `${kind}:${createHmac("sha256", secret).update(`${day}|${kind}|${value}`).digest("hex").slice(0, 32)}`;

  const device = /^([0-9a-f]{64})\.(-?\d{1,4})$/.exec(request.headers.get("x-device") ?? "");
  const zone = request.headers.get("x-vercel-ip-timezone");
  const expected = zone ? offsetOf(zone, now) : null;
  // No fingerprint means a script, not our page
  const suspicious = !device || (expected !== null && expected !== Number(device[2]));
  const limit = suspicious ? PROXY_LIMIT : VISITOR_LIMIT;

  const cookie = readCookie(request);
  const newCookie = cookie ? null : randomUUID();
  const { address, network } = addressKeys(ip);

  return {
    keys: [
      key("ip", address),
      key("net", network),
      key("dev", device?.[1] ?? "none"),
      key("id", cookie ?? newCookie!),
    ],
    limits: [limit, NETWORK_LIMIT, limit, limit],
    newCookie,
  };
}
