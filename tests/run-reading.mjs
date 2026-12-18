import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const chrome =
  process.env.CHROME_BIN ||
  (process.platform === "darwin"
    ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    : "google-chrome");
const dir = await mkdtemp(join(tmpdir(), "yuecun-reading-"));
try {
  await promisify(execFile)(
    "vite",
    ["build", "--config", "tests/vite.config.mjs", "--outDir", dir],
    { shell: process.platform === "win32" },
  );
  const html = await readFile("tests/reading.html", "utf8");
  const path = join(dir, "test.html");
  await writeFile(path, html.replace('type="module" src="./reading.test.ts"', 'src="./test.js"'));
  const { stdout } = await promisify(execFile)(
    chrome,
    [
      "--headless",
      "--window-size=1439,856",
      "--disable-background-networking",
      "--no-first-run",
      "--user-data-dir=" + join(dir, "profile"),
      "--dump-dom",
      pathToFileURL(path).href,
    ],
    { timeout: 60000, maxBuffer: 8 * 1024 * 1024 },
  );
  const output = stdout.match(/<pre id="results">([\s\S]*?)<\/pre>/)?.[1];
  if (!stdout.includes('data-test-state="passed"') || !output?.startsWith("PASS (")) {
    console.error(output || "浏览器未返回测试结果");
    process.exitCode = 1;
  } else {
    console.log(output.split("\n")[0]);
  }
} finally {
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
}
