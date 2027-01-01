import { createMcpHandler } from "mcp-handler";
import { describe, expect, it } from "vitest";
import { CONNECTOR_OPTIONS, registerOrionTools } from "./connector";
import { ORION_TOOLS } from "./orion-tools";
import type { ToolContext } from "./types";

const PROTOCOL = "2026-07-28";

/** The same handler the /api/mcp route serves, without the sign-in in front of it. */
const handler = createMcpHandler((server) => registerOrionTools(server, () => null), CONNECTOR_OPTIONS);
/** Signed in, for tools that read nothing from the database. */
const signedIn = createMcpHandler((server) => registerOrionTools(server, () => ({ db: {} as ToolContext["db"], userId: "u", origin: "https://orion.example", now: new Date("2027-01-10T00:00:00Z") })), CONNECTOR_OPTIONS);

function post(method: string, params: Record<string, unknown> = {}, to = handler, name?: string): Promise<Response> {
  const _meta = {
    "io.modelcontextprotocol/protocolVersion": PROTOCOL,
    "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
    "io.modelcontextprotocol/clientCapabilities": {},
  };
  return to(
    new Request("https://orion.example/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": PROTOCOL, "mcp-method": method, ...(name ? { "mcp-name": name } : {}) },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta } }),
    }),
  );
}

describe("Orion connector server", () => {
  it("lists every tool", async () => {
    const body = await (await post("tools/list")).text();
    for (const tool of ORION_TOOLS) expect(body).toContain(`"name":"${tool.name}"`);
  });

  it("passes numbers to a tool that works in exact decimals (made up)", async () => {
    const args = { price: 10, figures: { cash: 100, shares: 10, yearly: [1, 2.5] }, methods: [{ name: "cash", formula: "cash * 2 / shares" }], bear: { cash: "x0.5" }, bull: { cash: 150 }, tests: [{ name: "less cash", changes: { cash: 80 } }] };
    const body = await (await post("tools/call", { name: "check_rough_value", arguments: args }, signedIn, "check_rough_value")).text();
    expect(body).not.toContain("not valid");
    expect(body).toContain('\\"value\\": \\"20\\"');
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
