// Optional helper for a freshly extracted archive. Never overwrite an existing repository.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL(".", import.meta.url)));
const files = JSON.parse(readFileSync("release-files.json", "utf8"));
function run(bin, args, capture = false) {
  const result = spawnSync(bin, args, {
    encoding: "utf8",
    stdio: capture ? "pipe" : "inherit",
  });
  if (result.error || result.status !== 0)
    throw Error(
      "Could not run " +
        bin +
        " " +
        args[0] +
        ". Check that it is installed and authorized.",
    );
  return capture ? result.stdout.trim() : "";
}
if (existsSync(".git"))
  throw Error(
    "This folder already has Git history. Use the normal git push workflow.",
  );
if (files.some((path) => !existsSync(path)))
  throw Error(
    "The extracted source is incomplete. Extract the entire ZIP first.",
  );
run("git", ["--version"]);
run("gh", ["--version"]);
const login = spawnSync("gh", ["auth", "status", "--hostname", "github.com"], {
  stdio: "ignore",
});
if (login.status !== 0)
  run("gh", [
    "auth",
    "login",
    "--hostname",
    "github.com",
    "--git-protocol",
    "https",
    "--web",
  ]);
const owner = run("gh", ["api", "user", "--jq", ".login"], true);
const repo = owner + "/twiggy-genie";
const rl = createInterface({ input: process.stdin, output: process.stdout });
console.log("These source files will be public:\n" + files.join("\n"));
const answer = await rl.question(
  "Create https://github.com/" +
    repo +
    " as a new public repository? Type PUBLIC to publish: ",
);
rl.close();
if (answer.trim() !== "PUBLIC") process.exit(0);
run("git", ["init", "-b", "main"]);
run("git", ["add", "--", ...files]);
run("git", [
  "-c",
  "user.name=" + owner,
  "-c",
  "user.email=" + owner + "@users.noreply.github.com",
  "commit",
  "-m",
  "Build Twiggy Genie with a shared MCP commerce service",
]);
run("gh", [
  "repo",
  "create",
  repo,
  "--public",
  "--source=.",
  "--remote=origin",
  "--push",
]);
run("gh", ["repo", "view", repo, "--json", "url,visibility"]);
