import https from "node:https";
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP, BlockList } from "node:net";

// ChatGPT composer download hosts only. See the attachment-origin amendments in design D9.
const COMPOSER_DOWNLOAD_HOST = /^sdmntpr[a-z0-9]{2,32}\.oaiusercontent\.com$/;
/**
 * The same storage by its Azure name, which Chat mode sends. Anyone can register an unused Azure account
 * name (24 characters at most), so one counts only if OpenAI's own domain has the matching name: `composerTwin`.
 */
const AZURE_DOWNLOAD_HOST = /^oaisdmntpr([a-z0-9]{2,14})\.blob\.core\.windows\.net$/;
/** Ends in a dot, so a DNS search suffix can never supply a name OpenAI's domain doesn't have. */
const composerTwin = (hostname: string) => {
  const region = AZURE_DOWNLOAD_HOST.exec(hostname)?.[1];
  return region === undefined ? null : `sdmntpr${region}.oaiusercontent.com.`;
};
const MAX_EXTRA_HOSTS = 10;
const EXTRA_HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
/**
 * `STUDIO_EXTRA_DOWNLOAD_HOSTS`: exact hostnames, comma-separated, for when ChatGPT starts sending files from
 * somewhere new. No wildcards, addresses or ports; a malformed value stops the server. Every other check still applies.
 */
export function studioDownloadHostsFromEnv(value = process.env.STUDIO_EXTRA_DOWNLOAD_HOSTS): ReadonlySet<string> {
  const hosts = new Set((value ?? "").split(",").map((host) => host.trim().toLowerCase()).filter(Boolean));
  if (hosts.size > MAX_EXTRA_HOSTS || [...hosts].some((host) => !EXTRA_HOST.test(host))) {
    throw new Error(`STUDIO_EXTRA_DOWNLOAD_HOSTS must be at most ${MAX_EXTRA_HOSTS} exact hostnames such as files.example.com, separated by commas`);
  }
  return hosts;
}
const NO_EXTRA_HOSTS: ReadonlySet<string> = new Set();
export const STUDIO_FILE_BYTES = 25 * 1024 ** 2;
export const STUDIO_DOWNLOAD_MS = 20_000;
export class StudioIntakeError extends Error {
  constructor(readonly code: "origin" | "expired" | "download" | "size" | "image" | "busy" | "storage" | "limit" | "access" = "download") { super(code); }
}
const nonPublic4 = new BlockList();
const nonPublic6 = new BlockList();
const global6 = new BlockList();
global6.addSubnet("2000::", 3, "ipv6");
for (const [ip, bits] of [["0.0.0.0",8],["10.0.0.0",8],["100.64.0.0",10],["127.0.0.0",8],["169.254.0.0",16],["172.16.0.0",12],["192.0.0.0",24],["192.0.2.0",24],["192.168.0.0",16],["198.18.0.0",15],["198.51.100.0",24],["203.0.113.0",24],["224.0.0.0",4],["240.0.0.0",4]] as const) nonPublic4.addSubnet(ip, bits, "ipv4");
for (const [ip, bits] of [["::",96],["::ffff:0:0",96],["64:ff9b::",96],["64:ff9b:1::",48],["100::",64],["2001::",23],["2001:db8::",32],["2002::",16],["fc00::",7],["fe80::",10],["ff00::",8]] as const) nonPublic6.addSubnet(ip, bits, "ipv6");
export const publicDownloadAddress = (address: string) => {
  const family = isIP(address);
  return family === 4 ? !nonPublic4.check(address, "ipv4") : family === 6 && global6.check(address, "ipv6") && !nonPublic6.check(address, "ipv6");
};
/** Why: a malformed link, a host off the list, an Azure host OpenAI's domain doesn't match, or a non-public DNS answer. */
function refuseOrigin(origin: string | null, reason: "url" | "host" | "twin" | "address"): never {
  console.warn(JSON.stringify({ event: "studio_attachment_origin_refused", origin, reason }));
  throw new StudioIntakeError("origin");
}
export function studioDownloadUrl(raw: string, extraHosts = NO_EXTRA_HOSTS): URL {
  let url: URL;
  try { url = new URL(raw); } catch { return refuseOrigin(null, "url"); }
  // Check the raw authority as well, folding only ASCII case. URL normalizes empty
  // userinfo and escaped or IDNA-mapped hostnames.
  const authority = /^https:\/\/([^/?#]+)/i.exec(raw)?.[1]?.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  const defaultAuthority = authority === url.hostname || authority === `${url.hostname}:443`;
  if (url.protocol !== "https:" || url.port || !defaultAuthority || /[\\# \p{Cc}]/u.test(raw)) refuseOrigin(url.origin, "url");
  if (!COMPOSER_DOWNLOAD_HOST.test(url.hostname) && !AZURE_DOWNLOAD_HOST.test(url.hostname) && !extraHosts.has(url.hostname)) refuseOrigin(url.origin, "host");
  return url;
}
export type OriginalDownloader = (url: string) => Promise<Buffer>;

/** Every DNS answer for `hostname`, or none if the name doesn't exist. Any other DNS failure is a failed download. */
async function resolveAll(hostname: string, signal: AbortSignal) {
  return Promise.race([
    dnsLookup(hostname, { all: true }),
    new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(new StudioIntakeError("download")), { once: true })),
  ]).catch((error: unknown) => {
    const code = (error as { code?: unknown }).code;
    if (code === "ENOTFOUND" || code === "ENODATA") return [];
    throw new StudioIntakeError("download");
  });
}
const allPublic = (answers: { address: string }[]) => answers.length > 0 && answers.every((answer) => publicDownloadAddress(answer.address));

/** Never send application headers. The validated address is used by this very TLS connection. */
export async function downloadStudioOriginal(raw: string, extraHosts = NO_EXTRA_HOSTS): Promise<Buffer> {
  const url = studioDownloadUrl(raw, extraHosts);
  const signal = AbortSignal.timeout(STUDIO_DOWNLOAD_MS);
  const twin = extraHosts.has(url.hostname) ? null : composerTwin(url.hostname);
  if (twin && !allPublic(await resolveAll(twin, signal))) refuseOrigin(url.origin, "twin");
  const answers = await resolveAll(url.hostname, signal);
  // A host on the list that doesn't exist right now is a failed download; only a non-public answer is a refusal.
  if (!answers.length) throw new StudioIntakeError("download");
  if (!allPublic(answers)) refuseOrigin(url.origin, "address");
  const selected = answers[0]!;
  return new Promise<Buffer>((resolve, reject) => {
    const fail = (code: StudioIntakeError["code"]) => reject(new StudioIntakeError(code));
    const request = https.get(url, { signal, agent: false, family: selected.family,
      lookup: (_host, _options, callback) => callback(null, selected.address, selected.family),
      headers: { accept: "image/png, image/jpeg, image/webp", "accept-encoding": "identity" } }, (response) => {
      const status = response.statusCode ?? 0;
      const length = response.headers["content-length"];
      const declared = length === undefined ? null : /^\d+$/.test(length) ? Number(length) : NaN;
      const encoding = response.headers["content-encoding"];
      if (status !== 200 || (encoding && encoding !== "identity") || (declared !== null && (!Number.isSafeInteger(declared) || declared > STUDIO_FILE_BYTES))) {
        response.destroy(); return fail(status === 401 || status === 403 || status === 404 ? "expired" : declared !== null && declared > STUDIO_FILE_BYTES ? "size" : "download");
      }
      const chunks: Buffer[] = []; let total = 0;
      response.on("data", (chunk: Buffer) => {
        total += chunk.length;
        if (total > STUDIO_FILE_BYTES) { response.destroy(); fail("size"); } else chunks.push(chunk);
      });
      response.on("end", () => total === 0 || (declared !== null && total !== declared) ? fail("download") : resolve(Buffer.concat(chunks, total)));
      response.on("error", () => fail("download"));
      response.on("aborted", () => fail("download"));
    });
    request.on("error", () => fail("download"));
  });
}

/** The server's downloader. Reading the setting here makes a malformed one stop startup. */
export function studioDownloaderFromEnv(): OriginalDownloader {
  const extraHosts = studioDownloadHostsFromEnv();
  return (url) => downloadStudioOriginal(url, extraHosts);
}
