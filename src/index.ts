import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { JenkinsClient } from "./jenkins.js";

const client = new JenkinsClient();

const server = new McpServer({
  name: "mcp-jenkins",
  version: "1.0.0",
});

server.tool(
  "list_jobs",
  "List Jenkins jobs with their last build status.",
  {
    folder: z.string().optional().describe("Folder path (e.g., 'my-folder'). Omit for root."),
  },
  async ({ folder }) => {
    try {
      const result = await client.listJobs(folder);
      return { content: [{ type: "text", text: result }] };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { content: [{ type: "text", text: `Error: ${msg}` }], isError: true };
    }
  },
);

server.tool(
  "get_job",
  "Get Jenkins job details including parameters, recent builds, and health.",
  {
    job: z.string().describe("Job name or full path (e.g., 'my-folder/my-job')"),
  },
  async ({ job }) => {
    try {
      const result = await client.getJob(job);
      return { content: [{ type: "text", text: result }] };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { content: [{ type: "text", text: `Error: ${msg}` }], isError: true };
    }
  },
);

server.tool(
  "trigger_build",
  "Trigger a parameterized Jenkins build. For Git Parameter branches, use the full ref (e.g., 'origin/main'). Returns queue item ID for tracking.",
  {
    job: z.string().describe("Job name or full path"),
    parameters: z.record(z.string()).optional().describe("Build parameters as key-value pairs"),
    cause: z.string().optional().default("Triggered by Claude Code").describe("Build cause description shown in Jenkins"),
  },
  async ({ job, parameters, cause }) => {
    try {
      const result = await client.triggerBuild(job, parameters, cause);
      return { content: [{ type: "text", text: result }] };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { content: [{ type: "text", text: `Error: ${msg}` }], isError: true };
    }
  },
);

server.tool(
  "get_build",
  "Get build status and details. Omit buildNumber for the latest build.",
  {
    job: z.string().describe("Job name or full path"),
    buildNumber: z.number().optional().describe("Build number (omit for latest)"),
  },
  async ({ job, buildNumber }) => {
    try {
      const result = await client.getBuild(job, buildNumber);
      return { content: [{ type: "text", text: result }] };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { content: [{ type: "text", text: `Error: ${msg}` }], isError: true };
    }
  },
);

server.tool(
  "get_build_log",
  "Get console output from a build. Returns the last N lines by default.",
  {
    job: z.string().describe("Job name or full path"),
    buildNumber: z.number().optional().describe("Build number (omit for latest)"),
    tail: z.number().optional().default(200).describe("Number of lines from the end to return"),
  },
  async ({ job, buildNumber, tail }) => {
    try {
      const result = await client.getBuildLog(job, buildNumber, tail);
      return { content: [{ type: "text", text: result }] };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { content: [{ type: "text", text: `Error: ${msg}` }], isError: true };
    }
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
