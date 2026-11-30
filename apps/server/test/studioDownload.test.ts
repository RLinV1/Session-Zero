import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import https from "node:https";
import { lookup } from "node:dns/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { downloadStudioOriginal, publicDownloadAddress, studioDownloadHostsFromEnv, studioDownloadUrl, STUDIO_DOWNLOAD_MS, STUDIO_FILE_BYTES } from "../src/domain/studioDownload";
vi.mock("node:https", () => ({ default: { get: vi.fn() } }));
vi.mock("node:dns/promises", () => ({ lookup: vi.fn() }));
const origin = "https://sdmntpreastus3.oaiusercontent.com/file?signed=fixture";
let status = 200, headers: Record<string,string> = {}, chunks: Buffer[] = [], neverRespond = false;
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  status=200;headers={};chunks=[Buffer.from("synthetic-original")];neverRespond=false;
  vi.mocked(lookup).mockResolvedValue([{address:"8.8.8.8",family:4}] as never);
  vi.mocked(https.get).mockImplementation(((url: URL, options: https.RequestOptions, callback: (response: Readable) => void) => {
    const request = new EventEmitter();
    options.signal?.addEventListener("abort",()=>request.emit("error",new Error("aborted")),{once:true});
    if (!neverRespond) queueMicrotask(() => { const response=Readable.from(chunks); Object.assign(response,{statusCode:status,headers}); callback(response); });
    return request;
  }) as typeof https.get);
});
afterEach(()=>vi.restoreAllMocks());
describe("bounded host original download (FR-GM-26)",()=>{
  it.each(["eastus3", "northeu", "nznorth", "westus2", "a1", "a".repeat(32)])("accepts composer region %s on HTTPS port 443", (region) => {
    const host = `sdmntpr${region}.oaiusercontent.com`;
    expect(studioDownloadUrl(`https://${host}/file?signed=fixture`).hostname).toBe(host);
    expect(studioDownloadUrl(`https://${host}:443/a`).origin).toBe(`https://${host}`);
    expect(studioDownloadUrl(`HTTPS://${host.toUpperCase()}:443/a`).hostname).toBe(host);
    expect(console.warn).not.toHaveBeenCalled();
  });
  it.each([
    "https://oaiusercontent.com/a",
    "https://web-sandbox.oaiusercontent.com/a",
    "https://widget.web-sandbox.oaiusercontent.com/a",
    "https://files.oaiusercontent.com/a",
    "https://xsdmntprnortheu.oaiusercontent.com/a",
    "https://sdmntpr.oaiusercontent.com/a",
    "https://sdmntpra.oaiusercontent.com/a",
    "https://sdmntprnorth-eu.oaiusercontent.com/a",
    `https://sdmntpr${"a".repeat(33)}.oaiusercontent.com/a`,
    "https://sdmntprnortheu.oaiusercontent.com.evil.test/a",
    "https://sdmntprnortheu.oaiusercontent.com./a",
    "http://sdmntprnortheu.oaiusercontent.com/a",
    "https://sdmntprnortheu.oaiusercontent.com:8443/a",
    "https://user:pass@sdmntprnortheu.oaiusercontent.com/a",
    "https://@sdmntprnortheu.oaiusercontent.com/a",
    "https://sdmntprnortheu.oaiusercontent.com/a#fragment",
    "https://sdmntprnortheu.oaiusercontent.com/a#",
    "https://sdmntprnortheu.oaiusercontent.com\\@evil.test/a",
    "https://sdmntprnorth\teu.oaiusercontent.com/a",
    "https://sdmntprnortheu.oaiusercontent.com/a?sig=\u007f",
    "https://%73dmntprnortheu.oaiusercontent.com/a",
    "https://sdmntpr\u212a1.oaiusercontent.com/a",
    "https:sdmntprnortheu.oaiusercontent.com/a",
    "https://sdmntprnortheu.blob.core.windows.net/a",
    "https://xoaisdmntpreastus3.blob.core.windows.net/a",
    "https://oaisdmntpra.blob.core.windows.net/a",
    `https://oaisdmntpr${"a".repeat(15)}.blob.core.windows.net/a`,
    "https://oaisdmntpreast-us3.blob.core.windows.net/a",
    "https://a.oaisdmntpreastus3.blob.core.windows.net/a",
    "https://oaisdmntpreastus3.blob.core.windows.net.evil.test/a",
    "https://oaisdmntpreastus3.blob.core.windows.net./a",
    "https://oaisdmntpreastus3.blob.core.windows.net:8443/a",
    "https://oaisdmntpreastus3.file.core.windows.net/a",
    "http://oaisdmntpreastus3.blob.core.windows.net/a",
    "https://user:pass@oaisdmntpreastus3.blob.core.windows.net/a",
    "https://oaisdmntpreastus3.blob.core.windows.net/a#fragment",
    "https://account.blob.core.windows.net/a",
    "https://127.0.0.1/a",
    "https://[::1]/a",
    "file:///etc/passwd",
  ])("refuses %s before DNS", async (url) => {
    await expect(downloadStudioOriginal(url)).rejects.toMatchObject({ code: "origin" });
    expect(lookup).not.toHaveBeenCalled();
    expect(https.get).not.toHaveBeenCalled();
  });
  it("logs one structured line with only the normalized origin of a refused URL", async () => {
    await expect(downloadStudioOriginal("https://user:secret@web-sandbox.oaiusercontent.com/private-art.png?sig=synthetic-signature#fragment"))
      .rejects.toMatchObject({ code: "origin" });
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith(JSON.stringify({ event: "studio_attachment_origin_refused", origin: "https://web-sandbox.oaiusercontent.com", reason: "url" }));
  });
  it("logs no raw descriptor if the refused URL cannot be parsed", async () => {
    await expect(downloadStudioOriginal("private-art.png?sig=synthetic-signature")).rejects.toMatchObject({ code: "origin" });
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith(JSON.stringify({ event: "studio_attachment_origin_refused", origin: null, reason: "url" }));
  });
  it.each(["0.0.0.0","127.0.0.1","10.1.1.1","172.16.0.1","192.168.1.1","169.254.169.254","100.64.0.1","224.0.0.1","::1","::","::ffff:127.0.0.1","::ffff:169.254.169.254","fc00::1","fe80::1","64:ff9b::a9fe:a9fe","2001:db8::1"])("refuses non-public destination %s",async(address)=>{
    expect(publicDownloadAddress(address)).toBe(false);vi.mocked(lookup).mockResolvedValue([{address,family:address.includes(":")?6:4}] as never);
    await expect(downloadStudioOriginal(origin)).rejects.toMatchObject({code:"origin"});expect(https.get).not.toHaveBeenCalled();
  });
  it("pins the validated DNS address, uses normal TLS verification, and sends no application credentials",async()=>{
    expect(await downloadStudioOriginal(origin)).toEqual(chunks[0]);
    const options=vi.mocked(https.get).mock.calls[0]![1] as https.RequestOptions;
    expect(options).toMatchObject({agent:false,family:4,headers:{accept:"image/png, image/jpeg, image/webp","accept-encoding":"identity"}});
    expect(options.rejectUnauthorized).not.toBe(false);expect(options.headers).not.toHaveProperty("authorization");expect(options.headers).not.toHaveProperty("cookie");expect(options.headers).not.toHaveProperty("x-forwarded-for");
    const done=vi.fn();(options.lookup as unknown as (host:string,opts:object,callback:typeof done)=>void)("host",{},done);expect(done).toHaveBeenCalledWith(null,"8.8.8.8",4);expect(lookup).toHaveBeenCalledTimes(1);
  });
  it("rejects mixed public/private DNS answers before making a connection",async()=>{
    vi.mocked(lookup).mockResolvedValue([{address:"8.8.8.8",family:4},{address:"10.0.0.1",family:4}] as never);await expect(downloadStudioOriginal(origin)).rejects.toMatchObject({code:"origin"});expect(https.get).not.toHaveBeenCalled();
  });
  it.each([301,302,303,307,308,401,403,404,500])("does not follow response status %i",async(code)=>{
    status=code;headers={location:"http://169.254.169.254/"};await expect(downloadStudioOriginal(origin)).rejects.toBeInstanceOf(Error);expect(https.get).toHaveBeenCalledTimes(1);
  });
  it("bounds declared/streamed sizes, refuses compression and detects truncation",async()=>{
    for(const next of ([{"content-length":String(STUDIO_FILE_BYTES+1)},{"content-encoding":"gzip"},{"content-length":"999"},{"content-length":"invalid"}] as Record<string,string>[])) { headers=next;await expect(downloadStudioOriginal(origin)).rejects.toBeInstanceOf(Error); }
    headers={};chunks=[Buffer.alloc(STUDIO_FILE_BYTES),Buffer.alloc(1)];await expect(downloadStudioOriginal(origin)).rejects.toMatchObject({code:"size"});
  });
  it("passes the 20-second total deadline to both DNS and the connected request",async()=>{
    const controller=new AbortController();const timeout=vi.spyOn(AbortSignal,"timeout").mockReturnValue(controller.signal);neverRespond=true;
    const request=downloadStudioOriginal(origin); const refused = expect(request).rejects.toMatchObject({code:"download"});await new Promise((resolve)=>setImmediate(resolve));controller.abort();await refused;expect(timeout).toHaveBeenCalledWith(STUDIO_DOWNLOAD_MS);
    expect((vi.mocked(https.get).mock.calls[0]![1] as https.RequestOptions).signal).toBe(controller.signal);
  });
  describe("a regional Azure Blob host",()=>{
    const azure="https://oaisdmntpreastus3.blob.core.windows.net/a?sig=synthetic-signature", azureHost="oaisdmntpreastus3.blob.core.windows.net", twin="sdmntpreastus3.oaiusercontent.com.";
    const dns=(answers:Record<string,string[]|string>)=>vi.mocked(lookup).mockImplementation((async(host:string)=>{
      const found=answers[host];if(!Array.isArray(found))throw Object.assign(new Error("dns"),{code:found??"ENOTFOUND"});
      return found.map((address)=>({address,family:address.includes(":")?6:4}));
    }) as never);
    const refusal=(reason:string)=>expect(vi.mocked(console.warn).mock.calls).toEqual([[JSON.stringify({event:"studio_attachment_origin_refused",origin:`https://${azureHost}`,reason})]]);
    it.each(["eastus3","northeu","southcentralus","a1"])("downloads from region %s when OpenAI's own domain has the same name, pinned to the Azure address",async(region)=>{
      const host=`oaisdmntpr${region}.blob.core.windows.net`;dns({[`sdmntpr${region}.oaiusercontent.com.`]:["8.8.4.4"],[host]:["8.8.8.8"]});
      expect(await downloadStudioOriginal(`https://${host}/a`)).toEqual(chunks[0]);
      const [url,options]=vi.mocked(https.get).mock.calls[0]! as unknown as [URL,https.RequestOptions];expect(url.hostname).toBe(host);
      const done=vi.fn();(options.lookup as unknown as (host:string,opts:object,callback:typeof done)=>void)("host",{},done);expect(done).toHaveBeenCalledWith(null,"8.8.8.8",4);
      expect(console.warn).not.toHaveBeenCalled();
    });
    it.each(["ENOTFOUND","ENODATA"])("refuses it on %s for that name, without looking up or contacting the Azure host",async(code)=>{
      dns({[twin]:code,[azureHost]:["8.8.8.8"]});
      await expect(downloadStudioOriginal(azure)).rejects.toMatchObject({code:"origin"});
      expect(vi.mocked(lookup).mock.calls.map(([host])=>host)).toEqual([twin]);expect(https.get).not.toHaveBeenCalled();refusal("twin");
    });
    it.each([[[]],[["10.0.0.1"]],[["8.8.4.4","10.0.0.1"]]])("refuses it when that name answers %j",async(answers)=>{
      dns({[twin]:answers,[azureHost]:["8.8.8.8"]});await expect(downloadStudioOriginal(azure)).rejects.toMatchObject({code:"origin"});expect(https.get).not.toHaveBeenCalled();refusal("twin");
    });
    it("refuses a private Azure answer",async()=>{
      dns({[twin]:["8.8.4.4"],[azureHost]:["10.0.0.1"]});await expect(downloadStudioOriginal(azure)).rejects.toMatchObject({code:"origin"});expect(https.get).not.toHaveBeenCalled();refusal("address");
    });
    it("treats a failed lookup of that name as a failed download, not a refusal",async()=>{
      dns({[twin]:"EAI_AGAIN",[azureHost]:["8.8.8.8"]});await expect(downloadStudioOriginal(azure)).rejects.toMatchObject({code:"download"});expect(https.get).not.toHaveBeenCalled();expect(console.warn).not.toHaveBeenCalled();
    });
    it("checks the name before every download, and never follows a redirect",async()=>{
      dns({[twin]:["8.8.4.4"],[azureHost]:["8.8.8.8"]});status=302;headers={location:"https://evil.test/"};
      await expect(downloadStudioOriginal(azure)).rejects.toMatchObject({code:"download"});await expect(downloadStudioOriginal(azure)).rejects.toMatchObject({code:"download"});
      expect(vi.mocked(lookup).mock.calls.filter(([host])=>host===twin)).toHaveLength(2);expect(https.get).toHaveBeenCalledTimes(2);
    });
  });
  describe("STUDIO_EXTRA_DOWNLOAD_HOSTS",()=>{
    const extra=studioDownloadHostsFromEnv(" files.example.com, CDN2.example.org ,");
    it("accepts exactly the listed hosts, with every other check unchanged",async()=>{
      expect(await downloadStudioOriginal("https://files.example.com/a",extra)).toEqual(chunks[0]);expect(studioDownloadUrl("https://cdn2.example.org/a",extra).hostname).toBe("cdn2.example.org");
      vi.mocked(https.get).mockClear();
      for(const url of ["https://x.files.example.com/a","https://example.com/a","https://files.example.com.evil.test/a","http://files.example.com/a","https://files.example.com:8443/a","https://user@files.example.com/a","https://files.example.com/a#b"])
        await expect(downloadStudioOriginal(url,extra)).rejects.toMatchObject({code:"origin"});
      vi.mocked(lookup).mockResolvedValue([{address:"10.0.0.1",family:4}] as never);await expect(downloadStudioOriginal("https://files.example.com/a",extra)).rejects.toMatchObject({code:"origin"});
      expect(https.get).not.toHaveBeenCalled();
    });
    it("is empty when unset or blank, so a listed host is refused without it",async()=>{
      expect(studioDownloadHostsFromEnv(undefined).size).toBe(0);expect(studioDownloadHostsFromEnv(" ").size).toBe(0);
      await expect(downloadStudioOriginal("https://files.example.com/a")).rejects.toMatchObject({code:"origin"});
    });
    it.each(["*.example.com","https://files.example.com","files.example.com/a","files.example.com:443","files.example.com.","localhost","127.0.0.1","[::1]","user@files.example.com","-a.example.com","files_x.example.com","a.example.com;b.example.com",Array.from({length:11},(_,i)=>`h${i}.example.com`).join(",")])("stops the server on %s",(value)=>{
      expect(()=>studioDownloadHostsFromEnv(value)).toThrow(/STUDIO_EXTRA_DOWNLOAD_HOSTS/);
    });
  });
  it.each([["https://account.blob.core.windows.net/a","host"],["https://chatgpt.com/a","host"],["https://sdmntprnortheu.oaiusercontent.com:8443/a","url"],["not a url","url"]])("says why %s was refused",async(url,reason)=>{
    await expect(downloadStudioOriginal(url)).rejects.toMatchObject({code:"origin"});expect(JSON.parse(vi.mocked(console.warn).mock.calls[0]![0] as string)).toMatchObject({reason});
  });
});
