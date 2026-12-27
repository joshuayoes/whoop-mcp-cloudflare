import { reset } from "cloudflare:test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { toolRunner, tokenStore } from "../src/config";
import { ToolRunner } from "../src/tool-runner";
import { FakeWhoop, OWNER } from "./fake-whoop";
import { Browser, call, connect, env, readRpc, toolRequest, whoopCallback } from "./helpers";

let whoop: FakeWhoop;
beforeEach(async () => {
  await reset();
  whoop = new FakeWhoop().install();
});
afterEach(() => {
  vi.restoreAllMocks();
});

it("checks the owner again inside the object", async () => {
  await connect();
  const before = whoop.requests.length;
  const refused = await toolRunner(env).handleMcp(2002, toolRequest("get_recovery", {}));
  expect(refused.status).toBe(403);
  expect(whoop.requests.length).toBe(before);
  expect((await toolRunner(env).handleMcp(OWNER, toolRequest("get_recovery", {}))).status).toBe(200);
});

it("is reached only with a valid token, and never sees that token", async () => {
  const { access_token } = await connect();
  const handleMcp = vi.spyOn(ToolRunner.prototype, "handleMcp");
  expect((await call(toolRequest("get_recovery", {}, "nope"))).status).toBe(401);
  expect(handleMcp).not.toHaveBeenCalled();

  expect((await call(toolRequest("get_recovery", {}, access_token))).status).toBe(200);
  expect(handleMcp).toHaveBeenCalledOnce();
  const [user, request] = handleMcp.mock.calls[0]!;
  expect(user).toBe(OWNER);
  expect(JSON.stringify([...request.headers])).not.toContain(access_token);
});

it("lets a disconnect through while a tool call is refreshing, and keeps it disconnected", async () => {
  const { access_token } = await connect();
  const browser = new Browser(env);
  await browser.fetch(whoopCallback(await browser.post("/disconnect")));
  whoop.expireAccessTokens();
  const { promise, resolve } = Promise.withResolvers<void>();
  whoop.holdRefresh = promise;
  const calling = call(toolRequest("get_recovery", {}, access_token));
  await expect.poll(() => whoop.refreshes).toBe(1);

  expect((await browser.post("/disconnect/confirm")).status).toBe(200);
  expect(await tokenStore(env).isConnected()).toBe(false);
  resolve();
  const { result } = await readRpc(await calling);
  expect(result.isError).toBe(true);
  expect(result.content[0].text).toContain("reconnected");
  expect(await tokenStore(env).isConnected()).toBe(false);
});
