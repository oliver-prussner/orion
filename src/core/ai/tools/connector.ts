import type { McpServer } from "@modelcontextprotocol/server";
import { ORION_TOOLS } from "./orion-tools";
import { outcomeText, runTool } from "./run";
import type { ToolContext } from "./types";

export const CONNECTOR_NAME = "orion";
export const CONNECTOR_VERSION = "1.0.0";

/**
 * Registers every Orion tool on an MCP server (D-031). `contextFor` turns the
 * verified token on the request into a ToolContext; a call without one is refused.
 */
export function registerOrionTools(server: McpServer, contextFor: (authExtra: Record<string, unknown> | undefined) => ToolContext | null): void {
  for (const tool of ORION_TOOLS) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.input,
        annotations: { title: tool.title, readOnlyHint: tool.readOnly, destructiveHint: false, idempotentHint: tool.readOnly, openWorldHint: false },
      },
      async (args: unknown, extra: { http?: { authInfo?: { extra?: Record<string, unknown> } } }) => {
        const ctx = contextFor(extra.http?.authInfo?.extra);
        if (!ctx) return { content: [{ type: "text" as const, text: "Not signed in to Orion." }], isError: true };
        const outcome = await runTool(tool, ctx, args);
        return { content: [{ type: "text" as const, text: outcomeText(outcome) }], isError: !outcome.ok };
      },
    );
  }
}
