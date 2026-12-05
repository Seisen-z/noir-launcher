import { randomUUID } from "node:crypto";
import net from "node:net";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
const root = process.cwd(),
  env = { ...process.env };
delete env.TAURI_CONFIG;
const config = JSON.parse(
  await fs.readFile("src-tauri/tauri.conf.json", "utf8"),
);
const listener = net.createServer();
await new Promise((r) => listener.listen(0, "127.0.0.1", r));
const qaPort = listener.address().port;
await new Promise((r) => listener.close(r));
env.PANTHER_QA_PORT = String(qaPort);
const testConfig = {
  identifier: "com.panther.launcher.qa",
  app: {
    windows: [
      {
        ...config.app.windows[0],
        additionalBrowserArgs: `--remote-debugging-port=${qaPort}`,
        dataDirectory: path.join(
          root,
          "verification",
          "native-webview-config-" + randomUUID(),
        ),
      },
    ],
  },
};
function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(command, args, {
      cwd: root,
      env,
      stdio: "inherit",
      windowsHide: true,
      ...options,
    });
    p.on("error", reject);
    p.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(command + " exited " + code)),
    );
  });
}
await fs.mkdir("verification", { recursive: true });
try {
  await run(
    "cargo",
    ["build", "--offline", "--features", "tauri/custom-protocol"],
    {
      cwd: path.join(root, "src-tauri"),
      env: { ...env, TAURI_CONFIG: JSON.stringify(testConfig) },
    },
  );
  await run("rustc", [
    "tests/fixture-game.rs",
    "-o",
    "verification/fixture-game.exe",
  ]);
  await run("rustc", [
    "tests/fixture-installer.rs",
    "-o",
    "verification/fixture-installer.exe",
  ]);
  await run("rustc", [
    "tests/fixture-cloud-game.rs",
    "-o",
    "verification/fixture-cloud-game.exe",
  ]);
  await run(process.execPath, [
    process.env.PANTHER_QA_SCOPE === "transfers"
      ? "tests/native-transfer-runner.mjs"
      : ["integrations", "auth", "preparation", "cloud"].includes(
            process.env.PANTHER_QA_SCOPE,
          )
        ? "tests/native-integrations-runner.mjs"
        : "tests/native-smoke.mjs",
  ]);
} finally {
  // The normal executable never retains the QA debugging port.
  await run(
    "cargo",
    ["build", "--offline", "--features", "tauri/custom-protocol"],
    { cwd: path.join(root, "src-tauri") },
  );
}
