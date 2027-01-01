import { createMcpHandler } from "mcp-handler";
import { describe, expect, it } from "vitest";
import { CONNECTOR_OPTIONS, registerOrionTools } from "./connector";
import { ORION_TOOLS } from "./orion-tools";
import type { ToolContext } from "./types";

const PROTOCOL = "2026-07-28";

/** The same handler the /api/mcp route serves, without the sign-in in front of it. */
const handler = createMcpHandler((server) => registerOrionTools(server, () => null), CONNECTOR_OPTIONS);

function post(method: string, params: Record<string, unknown> = {}, to = handler): Promise<Response> {
  const _meta = {
    "io.modelcontextprotocol/protocolVersion": PROTOCOL,
    "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
    "io.modelcontextprotocol/clientCapabilities": {},
  };
  return to(
    new Request("https://orion.example/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": PROTOCOL, "mcp-method": method, ...(typeof params.name === "string" ? { "mcp-name": params.name } : {}) },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta } }),
    }),
  );
}

describe("Orion connector server", () => {
  it("reads a tool's numbers once: the server has already turned them into decimals", async () => {
    const signedIn = createMcpHandler((server) => registerOrionTools(server, () => ({ db: null, userId: "u", origin: "https://orion.example", now: new Date() }) as unknown as ToolContext), CONNECTOR_OPTIONS);
    const args = { price: 4, figures: { profit: 10 }, methods: [{ name: "peers", formula: "profit / 2" }], bear: { profit: "x0.5" }, bull: { profit: 12 }, tests: [{ name: "worse", changes: { profit: 8 } }] };
    const body = await (await post("tools/call", { name: "check_rough_value", arguments: args }, signedIn)).text();
    expect(body).toContain("lookAgainOnBase");
    expect(body).not.toContain("not valid");
  });

  it("lists every tool", async () => {
    const body = await (await post("tools/list")).text();
    for (const tool of ORION_TOOLS) expect(body).toContain(`"name":"${tool.name}"`);
  });

  it("answers a request for live updates and ends it at once, so no server request stays open", async () => {
    const response = await post("subscriptions/listen", { notifications: { toolsListChanged: true } });
    expect(response.status).toBe(200);
    // text() only resolves when the stream closes; before the fix it never did.
    const body = await response.text();
    expect(body).toContain("notifications/subscriptions/acknowledged");
    expect(body).toContain('"resultType":"complete"');
  }, 3000);
});
