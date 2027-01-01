// Runs in CI before a deploy. Finds or creates the D1 database, then fills in the
// account-specific parts of wrangler.json so none of them are committed to the repo.
// Usage: node scripts/prepare-deploy.mjs <path to write the Worker's secrets to>
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const secretsPath = process.argv[2];
if (!secretsPath) throw new Error("Pass the path to write the secrets file to.");

const config = JSON.parse(readFileSync("wrangler.json", "utf8"));
const database = config.d1_databases[0];

const url = new URL(process.env.APP_URL);
if (url.protocol !== "https:" || url.pathname !== "/" || url.search || url.hash) {
  throw new Error("APP_URL must be a bare https origin, e.g. https://couchlist.example.com");
}

const wrangler = (...args) =>
  execFileSync("npx", ["wrangler", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
const findDatabase = () =>
  JSON.parse(wrangler("d1", "list", "--json")).find((d) => d.name === database.database_name);

let found = findDatabase();
if (!found) {
  console.log(`Creating D1 database "${database.database_name}" in Oceania`);
  wrangler("d1", "create", database.database_name, "--location", "oc");
  found = findDatabase();
}
if (!found) throw new Error("The D1 database was created but is not listed yet. Re-run the job.");
database.database_id = found.uuid;

if (url.hostname.endsWith(".workers.dev")) config.workers_dev = true;
else config.routes = [{ pattern: url.hostname, custom_domain: true }];
writeFileSync("wrangler.json", JSON.stringify(config, null, 2));

const secrets = Object.fromEntries(config.secrets.required.map((name) => [name, process.env[name]]));
secrets.APP_URL = url.origin;
writeFileSync(secretsPath, JSON.stringify(secrets), { mode: 0o600 });
