// Run: node --test updates/test/
import test from "node:test";
import assert from "node:assert/strict";
import worker, { compare, mirror } from "../src/worker.js";

const GH = "https://github.com/VI-MP/VI-MP/releases/download";
const rel = (tag, prerelease, extra = {}) => ({
  tag_name: tag, prerelease, draft: false, html_url: "h", body: "notes", published_at: "2026-12-20T00:00:00Z", author: { login: "x" },
  assets: [`VI-MP-${tag}-windows-x64.zip`, "SHA256SUMS.txt", "SHA256SUMS.txt.sig", `VI-MP-Setup-${tag}-windows-x64.exe`]
    .map((name) => ({ name, size: 3, digest: "sha256:" + "a".repeat(64), browser_download_url: `${GH}/${tag}/${name}` })),
  ...extra,
});

function setup({ list, github = 200, files } = {}) {
  const cached = new Map();
  const net = { github, asked: 0, downloaded: 0 };
  globalThis.caches = { default: {
    match: async (k) => cached.get(k)?.clone(),
    put: async (k, r) => void cached.set(k, r),
  } };
  globalThis.fetch = async (url) => {
    if (url.startsWith("https://api.github.com/")) {
      net.asked++;
      return net.github === 200 ? Response.json(list) : new Response("no", { status: net.github });
    }
    net.downloaded++;
    return new Response("abc");
  };
  const env = { SOURCES: "github,r2", RELEASES_REPO: "VI-MP/VI-MP", FILES: files };
  const pending = [];
  const get = async (path, init) => {
    const r = await worker.fetch(new Request("https://updates.vimp.app" + path, init), env, { waitUntil: (p) => pending.push(p) });
    await Promise.all(pending);
    return r;
  };
  return { env, net, cached, get };
}

function bucket() {
  const m = new Map();
  return {
    m,
    async get(k) {
      if (!m.has(k)) return null;
      const t = m.get(k);
      return { json: async () => JSON.parse(t), body: t, size: t.length, httpEtag: '"e"' };
    },
    async put(k, v) { m.set(k, await new Response(v).text()); },
  };
}

const list = [rel("v0.3.8-beta.2", true), rel("v0.3.8-beta.10", true), rel("v0.3.7", false), rel("v0.3.9", false, { draft: true }), rel("nightly", true)];

test("versions order as semver", () => {
  const v = ["v0.2.3-beta.1", "v0.2.3-beta.2", "v0.2.3-beta.10", "v0.2.3-rc.1", "v0.2.3", "v0.2.4-beta.1", "v0.10.0"];
  assert.deepEqual([...v].reverse().sort(compare), v);
});

test("the launcher's lists: newest version first, no drafts, GitHub's own addresses", async () => {
  const { get, net } = setup({ list });
  const all = await (await get("/v1/releases")).json();
  assert.deepEqual(all.map((r) => r.tag_name), ["v0.3.8-beta.10", "v0.3.8-beta.2", "v0.3.7"]);
  assert.equal(all[0].author, undefined);
  assert.equal((await (await get("/v1/latest/stable")).json()).tag_name, "v0.3.7");
  const beta = await (await get("/v1/latest/beta")).json();
  assert.equal(beta.tag_name, "v0.3.8-beta.10");
  assert.equal(beta.assets[0].browser_download_url, `${GH}/v0.3.8-beta.10/VI-MP-v0.3.8-beta.10-windows-x64.zip`);
  assert.equal(net.asked, 1, "cached");
});

test("the site's answers and downloads", async () => {
  const { get } = setup({ list });
  const d = await (await get("/release.json")).json();
  assert.equal(d.stable.version, "0.3.7");
  assert.equal(d.stable.kind, "installer");
  assert.equal(d.beta.version, "0.3.8-beta.10");
  assert.equal((await get("/download")).headers.get("location"), `${GH}/v0.3.7/VI-MP-Setup-v0.3.7-windows-x64.exe`);
  assert.equal((await get("/download/beta")).headers.get("location"), `${GH}/v0.3.8-beta.10/VI-MP-Setup-v0.3.8-beta.10-windows-x64.exe`);
  assert.equal((await get("/download/v0.3.7/SHA256SUMS.txt")).headers.get("location"), `${GH}/v0.3.7/SHA256SUMS.txt`);
});

test("a beta older than the stable one is not offered", async () => {
  const { get } = setup({ list: [rel("v0.3.7", false), rel("v0.3.7-beta.2", true)] });
  assert.equal((await (await get("/release.json")).json()).beta, null);
  assert.equal((await (await get("/v1/latest/beta")).json()).tag_name, "v0.3.7");
});

test("the source code of a version", async () => {
  const own = rel("v0.3.8", false);
  own.assets.push({ name: "VI-MP-v0.3.8-source.tar.gz", size: 3, browser_download_url: `${GH}/v0.3.8/VI-MP-v0.3.8-source.tar.gz` });
  const { get } = setup({ list: [own, rel("v0.3.7", false)] });
  assert.equal((await get("/source/v0.3.8")).headers.get("location"), `${GH}/v0.3.8/VI-MP-v0.3.8-source.tar.gz`);
  assert.equal((await get("/source/v0.3.7")).headers.get("location"), "https://github.com/VI-MP/VI-MP/tree/v0.3.7");
  assert.equal((await get("/source/v9.9.9")).status, 404);
  assert.equal((await (await get("/release.json")).json()).stable.source, "https://github.com/VI-MP/VI-MP/tree/v0.3.8");
});

test("a bucket whose stable release is not signed is not a source", async () => {
  const files = bucket();
  const old = rel("v0.3.8", false);
  old.assets = old.assets.filter((a) => !a.name.endsWith(".sig"));
  await mirror(setup({ list: [rel("v0.3.9-beta.1", true), old], files }).env);
  files.m.delete("latest.json");
  assert.equal((await setup({ github: 403, files }).get("/v1/releases")).status, 503);
});

test("it redirects nowhere else", async () => {
  const { get } = setup({ list });
  for (const p of ["/download/v0.3.7/other.zip", "/download/v9.9.9/x.zip", "/download/v0.3.7/https:%2F%2Fevil.example", "/x"]) assert.equal((await get(p)).status, 404, p);
  assert.equal((await get("/v1/releases", { method: "POST" })).status, 405);
});

test("GitHub down: the last good answer, or 503 with none", async () => {
  const { get, net, cached } = setup({ list });
  await get("/v1/releases");
  cached.delete("https://updates.vimp.app/__cache/releases");
  net.github = 403;
  assert.equal((await (await get("/v1/latest/stable")).json()).tag_name, "v0.3.7");
  assert.equal((await setup({ github: 403 }).get("/v1/releases")).status, 503);
});

test("GitHub gone: the bucket's copy answers, with this host's addresses", async () => {
  const files = bucket();
  const a = setup({ list, files });
  await mirror(a.env);
  assert.deepEqual(JSON.parse(files.m.get("index.json")).map((r) => r.tag_name), ["v0.3.8-beta.10", "v0.3.7"]);
  assert.equal(a.net.downloaded, 8);
  await mirror(a.env);
  assert.equal(a.net.downloaded, 8, "nothing new, nothing copied");

  const { get } = setup({ github: 404, files });
  const r = await (await get("/v1/latest/stable")).json();
  assert.equal(r.assets[0].browser_download_url, "https://updates.vimp.app/download/v0.3.7/VI-MP-v0.3.7-windows-x64.zip");
  const f = await get("/download/v0.3.7/VI-MP-v0.3.7-windows-x64.zip");
  assert.equal(f.status, 200);
  assert.equal(await f.text(), "abc");
});

test("a copy that breaks half way is not listed", async () => {
  const files = bucket();
  const { env } = setup({ list, files });
  const ok = globalThis.fetch;
  globalThis.fetch = async (u) => (u.includes("Setup") ? new Response("no", { status: 500 }) : ok(u));
  await assert.rejects(mirror(env));
  assert.equal(files.m.has("index.json"), false);
});

test("the bucket offers signed releases only", async () => {
  const files = bucket();
  const unsigned = rel("v0.3.8", false);
  unsigned.assets = unsigned.assets.filter((a) => !a.name.endsWith(".sig"));
  await mirror(setup({ list: [unsigned, rel("v0.3.7", false)], files }).env);
  await mirror(setup({ list: [rel("v0.3.7", false)], files }).env);
  const { get } = setup({ github: 404, files });
  assert.deepEqual((await (await get("/v1/releases")).json()).map((r) => r.tag_name), ["v0.3.7"]);
});

// A Forgejo that wants its token, with the releases of `list`.
function withForgejo(list, { files, status = 200 } = {}) {
  const s = setup({ github: 404, files });
  Object.assign(s.env, { SOURCES: "forgejo,r2", FORGEJO_URL: "https://git.example", FORGEJO_REPO: "vimp/vimp", FORGEJO_TOKEN: "secret" });
  const asked = [];
  const state = { status };
  globalThis.fetch = async (url, init) => {
    asked.push(url);
    assert.ok(url.startsWith("https://git.example/"), url);
    assert.equal(init.headers.authorization, "token secret");
    assert.equal(init.redirect, "manual");
    if (state.status !== 200) return new Response(null, { status: state.status, headers: { location: "https://elsewhere.example/" } });
    return url.includes("/api/v1/") ? Response.json(list) : new Response("abc");
  };
  return { ...s, asked, state };
}

test("Forgejo: the same launcher addresses, and the files without an account", async () => {
  const { get, asked } = withForgejo(list.map((r) => ({ ...r, html_url: "https://git.example/private" })));
  const r = await (await get("/v1/latest/stable")).json();
  assert.equal(r.assets[0].browser_download_url, "https://updates.vimp.app/download/v0.3.7/VI-MP-v0.3.7-windows-x64.zip");
  assert.doesNotMatch(await (await get("/v1/releases")).text(), /git\.example|secret/);
  assert.equal((await (await get("/release.json")).json()).stable.source, "https://updates.vimp.app/source/v0.3.7");
  const f = await get("/download/v0.3.7/VI-MP-v0.3.7-windows-x64.zip");
  assert.equal(await f.text(), "abc");
  assert.equal(asked.at(-1), "https://git.example/vimp/vimp/releases/download/v0.3.7/VI-MP-v0.3.7-windows-x64.zip");
  const before = asked.length;
  for (const p of ["/download/v0.3.7/private.txt", "/download/v0.3.9/VI-MP-v0.3.9-windows-x64.zip", "/download/v0.3.7/..%2Fx"]) assert.equal((await get(p)).status, 404, p);
  assert.equal(asked.length, before, "unlisted files are not asked for");
  assert.deepEqual(await (await get("/health")).json(), {
    service: "VI:MP updates", ok: true, sources: ["forgejo", "r2"], files: "updates.vimp.app",
    stable: { tag: "v0.3.7", signed: true }, beta: { tag: "v0.3.8-beta.10", signed: true },
  });
});

test("Forgejo: a redirect is refused, and the bucket answers when it is down", async () => {
  const files = bucket();
  const a = withForgejo(list, { files });
  await mirror(a.env);
  const b = withForgejo(list, { files, status: 302 });
  assert.equal((await (await b.get("/v1/latest/stable")).json()).tag_name, "v0.3.7");
  assert.equal(await (await b.get("/download/v0.3.7/SHA256SUMS.txt")).text(), "abc");
  assert.equal((await withForgejo(list, { status: 302 }).get("/v1/releases")).status, 503);
});

test("the panel is the maintainer's only", async () => {
  const { env, get } = setup({ list });
  const ask = (access) => worker.fetch(new Request("https://updates.vimp.app/admin"), env, { waitUntil() {}, access });
  const as = (aud, email) => ({ aud, getIdentity: async () => ({ email }) });
  assert.equal((await ask(as(undefined, undefined))).status, 403, "no secrets: nobody");
  Object.assign(env, { ADMIN_AUD: "app", ADMIN_EMAIL: "me@example.com" });
  assert.equal((await get("/admin")).status, 403);
  assert.equal((await ask(as("other", "me@example.com"))).status, 403);
  assert.equal((await ask(as("app", "you@example.com"))).status, 403);
  const r = await ask(as("app", "Me@example.com"));
  assert.equal(r.status, 200);
  assert.match(await r.text(), /v0\.3\.7/);
});

test("GitHub refuses a data centre that never asked before: the list the scheduled job left answers", async () => {
  const files = bucket();
  const old = rel("v0.3.8", false);
  old.assets = old.assets.filter((a) => !a.name.endsWith(".sig"));
  await mirror(setup({ list: [rel("v0.3.9-beta.1", true), old], files }).env);
  const { get } = setup({ github: 403, files });
  const r = await (await get("/v1/latest/stable")).json();
  assert.equal(r.tag_name, "v0.3.8");
  assert.equal(r.assets[0].browser_download_url, `${GH}/v0.3.8/VI-MP-v0.3.8-windows-x64.zip`, "not signed: still from GitHub");
  assert.equal((await get("/v1/releases")).status, 200);
});
