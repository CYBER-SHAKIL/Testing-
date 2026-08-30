import axios from "axios";

export interface RepoInfo {
  owner: string;
  repo: string;
  fullName: string;
  htmlUrl: string;
  cloneUrl: string;
  isPublic: boolean;
  description: string | null;
  stars: number;
  defaultBranch: string;
}

/**
 * Parse a GitHub URL in any common format and extract owner + repo.
 * Accepts:
 *   https://github.com/OWNER/REPO
 *   https://github.com/OWNER/REPO.git
 *   git@github.com:OWNER/REPO.git
 *   OWNER/REPO  (shorthand)
 */
export function parseGithubUrl(input: string): { owner: string; repo: string } | null {
  const s = input.trim().replace(/\.git$/, "");

  // Full HTTPS URL
  const httpsMatch = s.match(/github\.com\/([^/\s]+)\/([^/\s]+)/);
  if (httpsMatch) return { owner: httpsMatch[1], repo: httpsMatch[2] };

  // SSH git@github.com:OWNER/REPO
  const sshMatch = s.match(/git@github\.com:([^/\s]+)\/([^/\s]+)/);
  if (sshMatch) return { owner: sshMatch[1], repo: sshMatch[2] };

  // Shorthand OWNER/REPO
  const shortMatch = s.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  if (shortMatch) return { owner: shortMatch[1], repo: shortMatch[2] };

  return null;
}

/**
 * Validate a GitHub repo URL and return its metadata.
 * Works for any public repo — no auth needed.
 */
export async function validateRepoUrl(repoUrl: string): Promise<RepoInfo> {
  const parsed = parseGithubUrl(repoUrl);
  if (!parsed) throw new Error("Invalid GitHub URL. Use: https://github.com/USER/REPO.git");

  const { owner, repo } = parsed;

  const res = await axios.get(`https://api.github.com/repos/${owner}/${repo}`, {
    headers: { Accept: "application/vnd.github.v3+json" },
    timeout: 8000,
  });

  const d = res.data as {
    full_name: string;
    html_url: string;
    clone_url: string;
    private: boolean;
    description: string | null;
    stargazers_count: number;
    default_branch: string;
  };

  return {
    owner,
    repo,
    fullName: d.full_name,
    htmlUrl: d.html_url,
    cloneUrl: d.clone_url,
    isPublic: !d.private,
    description: d.description,
    stars: d.stargazers_count,
    defaultBranch: d.default_branch,
  };
}

/**
 * Generate a Render one-click deploy URL from a GitHub repo URL.
 */
export function generateRenderDeployUrl(repoHtmlUrl: string): string {
  const clean = repoHtmlUrl.replace(/\.git$/, "");
  return `https://render.com/deploy?repo=${clean}`;
}

/**
 * Generate a render.yaml content string for the bot repo.
 */
export function generateRenderYaml(botName: string, prefix: string): string {
  const serviceName = botName.replace(/[^a-zA-Z0-9-]/g, "-").toLowerCase().slice(0, 40) || "shakil-bot";
  return `services:
  - type: web
    name: ${serviceName}
    env: node
    plan: free
    buildCommand: npm install
    startCommand: node index.js
    autoDeploy: false
    envVars:
      - key: BOT_NAME
        value: "${botName}"
      - key: PREFIX
        value: "${prefix}"
      - key: NODE_ENV
        value: production
`;
}
