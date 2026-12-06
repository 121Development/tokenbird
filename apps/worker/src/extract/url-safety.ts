import { ApiError } from "../errors.js";

/** Resolves a hostname to its IP addresses. */
export type Resolver = (host: string) => Promise<string[]>;

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

function v4ToInt(ip: string): number {
  return ip.split(".").reduce((n, p) => n * 256 + Number(p), 0);
}

const V4_BLOCKS: Array<[string, number]> = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

export function isPrivateV4(ip: string): boolean {
  const n = v4ToInt(ip);
  return V4_BLOCKS.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return ((n & mask) >>> 0) === ((v4ToInt(base) & mask) >>> 0);
  });
}

/** Expand an IPv6 address into 8 16-bit groups. */
function v6Groups(ip: string): number[] | null {
  let s = ip.replace(/^\[|\]$/g, "").toLowerCase();
  const zone = s.indexOf("%");
  if (zone >= 0) s = s.slice(0, zone);
  // Embedded IPv4 tail.
  const v4 = s.match(/(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4) {
    const n = v4ToInt(v4[1]!);
    s = s.slice(0, -v4[1]!.length) + ((n >>> 16) & 0xffff).toString(16) + ":" + (n & 0xffff).toString(16);
  }
  const [head, tail] = s.split("::");
  const h = head ? head.split(":") : [];
  const t = tail !== undefined ? (tail ? tail.split(":") : []) : null;
  const groups = t === null ? h : [...h, ...Array(8 - h.length - t.length).fill("0"), ...t];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.map((g) => parseInt(g, 16));
}

export function isPrivateV6(ip: string): boolean {
  const g = v6Groups(ip);
  if (!g) return true; // unparseable: treat as unsafe
  const all0 = (from: number, to: number) => g.slice(from, to).every((x) => x === 0);
  if (all0(0, 8)) return true; // ::
  if (all0(0, 7) && g[7] === 1) return true; // ::1
  if ((g[0]! & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((g[0]! & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g[0]! & 0xff00) === 0xff00) return true; // multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // documentation
  const embedded = () => `${g[6]! >> 8}.${g[6]! & 255}.${g[7]! >> 8}.${g[7]! & 255}`;
  if (all0(0, 5) && g[5] === 0xffff) return isPrivateV4(embedded()); // ::ffff:a.b.c.d
  if (all0(0, 6)) return isPrivateV4(embedded()); // ::a.b.c.d (deprecated)
  if (g[0] === 0x64 && g[1] === 0xff9b && all0(2, 6)) return isPrivateV4(embedded()); // NAT64
  return false;
}

export function isPrivateIp(ip: string): boolean {
  return IPV4.test(ip) ? isPrivateV4(ip) : isPrivateV6(ip);
}

const blocked = (why: string) => new ApiError("blocked_url", `This link can't be fetched: ${why}.`);

/**
 * Validate a URL before fetching it: http or https on ports 80/443, a named
 * host (not an IP address, not localhost or an internal name) that resolves
 * only to public addresses. Returns the parsed URL. Throws blocked_url.
 */
export async function checkUrl(raw: string, resolve: Resolver): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw blocked("not a valid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw blocked("only http and https are allowed");
  if (url.port && url.port !== "80" && url.port !== "443") throw blocked("only ports 80 and 443 are allowed");
  if (url.username || url.password) throw blocked("credentials in links are not allowed");
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  // The URL parser normalises numeric forms ("0x7f.1", "2130706433") to dotted IPv4.
  if (IPV4.test(host) || host.startsWith("[") || host.includes(":")) throw blocked("IP-address hosts are not allowed");
  if (!host.includes(".") || host === "localhost" || /\.(localhost|local|internal|intranet|lan|home\.arpa)$/.test(host))
    throw blocked("internal hosts are not allowed");
  let addrs: string[];
  try {
    addrs = await resolve(host);
  } catch {
    throw new ApiError("fetch_failed", "The link's host could not be resolved.");
  }
  if (addrs.length === 0) throw new ApiError("fetch_failed", "The link's host could not be resolved.");
  if (addrs.some(isPrivateIp)) throw blocked("the host resolves to a private address");
  return url;
}

/** Resolver using DNS over HTTPS (Cloudflare 1.1.1.1), for the Worker. */
export function dohResolver(fetcher: typeof fetch = fetch): Resolver {
  return async (host) => {
    const out: string[] = [];
    for (const type of ["A", "AAAA"]) {
      const r = await fetcher(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`, {
        headers: { accept: "application/dns-json" },
      });
      if (!r.ok) throw new Error(`DoH ${r.status}`);
      const j = (await r.json()) as { Answer?: Array<{ type: number; data: string }> };
      for (const a of j.Answer ?? []) if (a.type === 1 || a.type === 28) out.push(a.data);
    }
    return out;
  };
}
