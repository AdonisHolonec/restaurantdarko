import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { createReadStream } from "node:fs";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import chromium from "@sparticuz/chromium";

const ROOT = process.cwd();
const DIST = path.join(ROOT, "dist");
const PORT = 4178;
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon"
};

function startServer() {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://127.0.0.1:" + PORT);
      let pathname = decodeURIComponent(url.pathname);
      if (pathname === "/") pathname = "/index.html";
      const file = path.resolve(ROOT, "." + pathname);
      if (!file.startsWith(ROOT + path.sep) && file !== path.join(ROOT, "index.html")) {
        res.writeHead(403).end("Forbidden");
        return;
      }
      const stat = await fs.stat(file);
      if (!stat.isFile()) {
        res.writeHead(404).end("Not found");
        return;
      }
      res.writeHead(200, {
        "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
        "Cache-Control": "no-store"
      });
      createReadStream(file).pipe(res);
    } catch {
      res.writeHead(404).end("Not found");
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(PORT, "127.0.0.1", () => resolve(server));
  });
}

async function copySiteToDist() {
  await fs.rm(DIST, { recursive: true, force: true });
  await fs.mkdir(DIST, { recursive: true });
  const excluded = new Set(["node_modules", ".git", ".vercel", "dist", ".build", "package.json", "package-lock.json", "vercel.json"]);
  for (const entry of await fs.readdir(ROOT, { withFileTypes: true })) {
    if (excluded.has(entry.name)) continue;
    await fs.cp(
      path.join(ROOT, entry.name),
      path.join(DIST, entry.name),
      { recursive: true, force: true }
    );
  }
}

async function main() {
  const server = await startServer();
  let browser;
  try {
    browser = await puppeteer.launch({
      args: chromium.args,
      executablePath: await chromium.executablePath(),
      headless: true
    });
    const page = await browser.newPage({
      viewport: { width: 1440, height: 1100 },
      deviceScaleFactor: 1
    });
    page.setDefaultTimeout(90000);
    await page.goto("http://127.0.0.1:" + PORT + "/", {
      waitUntil: "domcontentloaded",
      timeout: 90000
    });
    await page.waitForFunction(() => {
      const root = document.querySelector("#dc-root");
      return root && root.querySelector("h1") && (root.innerText || "").trim().length > 400;
    });
    await page.waitForFunction(() => window.ORIZONT && typeof window.ORIZONT.refresh === "function");
    await page.evaluate(async () => { await window.ORIZONT.refresh(); return true; });
    await page.waitForFunction(() => {
      const root = document.querySelector("#dc-root");
      return root && root.querySelector("#meniu-complet") && (root.innerText || "").trim().length > 800;
    });
    await page.evaluate(() => document.fonts ? document.fonts.ready.then(() => true) : true);
    await new Promise(resolve => setTimeout(resolve, 700));

    const snapshot = await page.evaluate(() => {
      const root = document.querySelector("#dc-root");
      if (!root || !root.innerHTML.trim()) throw new Error("React root is empty; refusing to publish an empty prerender.");
      const heading = root.querySelector("h1");
      const text = (root.innerText || "").trim();
      if (!heading || text.length < 800) throw new Error("Rendered page content is incomplete; refusing to publish.");
      const headAssets = Array.from(document.head.querySelectorAll('style, link[rel="stylesheet"], link[rel="preconnect"]'))
        .map(node => node.outerHTML)
        .join("\n");
      return { html: root.innerHTML, headAssets, textLength: text.length, heading: heading.textContent.trim() };
    });

    await copySiteToDist();
    const outputPath = path.join(DIST, "index.html");
    let output = await fs.readFile(outputPath, "utf8");
    const startMarker = "<!-- SEO_PRERENDER_START -->";
    const endMarker = "<!-- SEO_PRERENDER_END -->";
    const start = output.indexOf(startMarker);
    const end = output.indexOf(endMarker);
    if (start >= 0 && end > start) {
      output = output.slice(0, start) + output.slice(end + endMarker.length);
    }
    const block = startMarker + "\n<div id=\"seo-prerender\">\n" +
      snapshot.html + "\n</div>\n" + endMarker;
    const dcTag = /<x-dc(?:\s[^>]*)?>/i;
    if (!dcTag.test(output)) throw new Error("Could not find the <x-dc> application template in index.html.");
    output = output.replace(dcTag, block + "\n$&");
    output = output.replace("</head>", "<!-- SEO_PRERENDER_ASSETS_START -->\n" + snapshot.headAssets + "\n<!-- SEO_PRERENDER_ASSETS_END -->\n</head>");
    await fs.writeFile(outputPath, output, "utf8");
    console.log("SEO prerender generated:", {
      heading: snapshot.heading,
      renderedTextCharacters: snapshot.textLength,
      htmlBytes: Buffer.byteLength(snapshot.html),
      headAssetsBytes: Buffer.byteLength(snapshot.headAssets)
    });
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => {
  console.error("SEO prerender failed:", error);
  process.exitCode = 1;
});
