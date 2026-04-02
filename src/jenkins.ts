interface JobSummary {
  name: string;
  url: string;
  color: string;
  lastBuild: { number: number; result: string; timestamp: number } | null;
}

interface QueueItemRef {
  queueId: number;
  url: string;
}

export class JenkinsClient {
  private baseUrl: string;
  private authHeader: string;
  private crumb: { field: string; value: string } | null = null;

  constructor() {
    const url = process.env.JENKINS_URL;
    const user = process.env.JENKINS_USER;
    const token = process.env.JENKINS_TOKEN;

    if (!url || !user || !token) {
      throw new Error("JENKINS_URL, JENKINS_USER, and JENKINS_TOKEN must be set");
    }

    this.baseUrl = url.replace(/\/+$/, "");
    this.authHeader = "Basic " + Buffer.from(`${user}:${token}`).toString("base64");
  }

  private jobPath(name: string): string {
    return name
      .split("/")
      .map((s) => `job/${encodeURIComponent(s)}`)
      .join("/");
  }

  private async fetchCrumb(): Promise<void> {
    const res = await fetch(`${this.baseUrl}/crumbIssuer/api/json`, {
      headers: { Authorization: this.authHeader },
    });
    if (res.ok) {
      const data = (await res.json()) as { crumbRequestField: string; crumb: string };
      this.crumb = { field: data.crumbRequestField, value: data.crumb };
    }
    // If crumb issuer is disabled, crumb stays null (that's fine)
  }

  private async request(path: string, options: RequestInit = {}): Promise<Response> {
    const headers: Record<string, string> = {
      Authorization: this.authHeader,
      ...(options.headers as Record<string, string>),
    };

    if (options.method === "POST") {
      if (!this.crumb) {
        await this.fetchCrumb();
      }
      if (this.crumb) {
        headers[this.crumb.field] = this.crumb.value;
      }
    }

    const res = await fetch(`${this.baseUrl}${path}`, {
      ...options,
      headers,
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Jenkins ${res.status}: ${body.slice(0, 500)}`);
    }

    return res;
  }

  async listJobs(folder?: string): Promise<string> {
    const base = folder ? `/${this.jobPath(folder)}` : "";
    const tree = "jobs[name,url,color,lastBuild[number,result,timestamp]]";
    const res = await this.request(`${base}/api/json?tree=${encodeURIComponent(tree)}`);
    const data = (await res.json()) as { jobs: JobSummary[] };

    if (!data.jobs?.length) return "No jobs found.";

    return data.jobs
      .map((j) => {
        const lb = j.lastBuild;
        const status = lb ? `#${lb.number} ${lb.result ?? "BUILDING"} (${new Date(lb.timestamp).toISOString()})` : "no builds";
        return `${j.name} [${j.color}] — ${status}`;
      })
      .join("\n");
  }

  async getJob(jobName: string): Promise<string> {
    const res = await this.request(`/${this.jobPath(jobName)}/api/json`);
    const data = (await res.json()) as Record<string, unknown>;

    const lines: string[] = [];
    lines.push(`Job: ${data.fullName ?? data.name}`);
    lines.push(`URL: ${data.url}`);
    lines.push(`Buildable: ${data.buildable}`);

    // Extract parameters
    const properties = data.property as Array<{ _class: string; parameterDefinitions?: Array<{ name: string; type: string; description: string; defaultParameterValue?: { value: string }; choices?: string[] }> }> | undefined;
    if (properties) {
      for (const prop of properties) {
        if (prop.parameterDefinitions) {
          lines.push("\nParameters:");
          for (const p of prop.parameterDefinitions) {
            const def = p.defaultParameterValue?.value ?? "";
            const choices = p.choices?.length ? ` [choices: ${p.choices.join(", ")}]` : "";
            lines.push(`  ${p.name} (${p.type}): default="${def}"${choices}${p.description ? ` — ${p.description}` : ""}`);
          }
        }
      }
    }

    // Last builds
    const builds = data.builds as Array<{ number: number; result: string; url: string }> | undefined;
    if (builds?.length) {
      lines.push(`\nRecent builds (${Math.min(builds.length, 10)} shown):`);
      for (const b of builds.slice(0, 10)) {
        lines.push(`  #${b.number} ${b.result ?? "BUILDING"}`);
      }
    }

    return lines.join("\n");
  }

  async triggerBuild(jobName: string, parameters?: Record<string, string>, cause?: string): Promise<string> {
    const causeText = cause ?? "Triggered by Claude Code";
    const hasParams = parameters && Object.keys(parameters).length > 0;
    const endpoint = hasParams ? "buildWithParameters" : "build";
    const causeParam = `cause=${encodeURIComponent(causeText)}`;

    let body: string | undefined;
    const headers: Record<string, string> = {};

    if (hasParams) {
      const formData = new URLSearchParams();
      for (const [k, v] of Object.entries(parameters)) {
        formData.append(k, v);
      }
      body = formData.toString();
      headers["Content-Type"] = "application/x-www-form-urlencoded";
    }

    const res = await this.request(`/${this.jobPath(jobName)}/${endpoint}?${causeParam}`, {
      method: "POST",
      headers,
      body,
    });

    const location = res.headers.get("Location");
    if (location) {
      const match = location.match(/\/queue\/item\/(\d+)/);
      if (match) {
        return `Build queued. Queue item ID: ${match[1]}. Use get_build to check status once it starts.`;
      }
    }

    return "Build triggered successfully.";
  }

  async getBuild(jobName: string, buildNumber?: number): Promise<string> {
    const num = buildNumber ?? "lastBuild";
    const res = await this.request(`/${this.jobPath(jobName)}/${num}/api/json`);
    const data = (await res.json()) as Record<string, unknown>;

    const lines: string[] = [];
    lines.push(`Build: ${data.displayName ?? `#${data.number}`}`);
    lines.push(`Result: ${data.result ?? "IN PROGRESS"}`);
    lines.push(`Building: ${data.building}`);
    lines.push(`Duration: ${Math.round((data.duration as number) / 1000)}s`);
    lines.push(`Timestamp: ${new Date(data.timestamp as number).toISOString()}`);
    lines.push(`URL: ${data.url}`);

    // Extract parameters from actions
    const actions = data.actions as Array<{ _class: string; parameters?: Array<{ name: string; value: string }> }> | undefined;
    if (actions) {
      for (const action of actions) {
        if (action.parameters?.length) {
          lines.push("\nParameters:");
          for (const p of action.parameters) {
            lines.push(`  ${p.name} = ${p.value}`);
          }
        }
      }
    }

    return lines.join("\n");
  }

  async getBuildLog(jobName: string, buildNumber?: number, tail?: number): Promise<string> {
    const num = buildNumber ?? "lastBuild";
    const res = await this.request(`/${this.jobPath(jobName)}/${num}/consoleText`);
    const text = await res.text();

    const lines = text.split("\n");
    const limit = tail ?? 200;
    if (lines.length > limit) {
      return `... (${lines.length - limit} lines omitted)\n` + lines.slice(-limit).join("\n");
    }
    return text;
  }
}
