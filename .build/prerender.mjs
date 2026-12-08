import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { createReadStream } from "node:fs";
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
    // The page runtime mounts <helmet> scripts asynchronously. In production builds,
    // React can render before the CMS adapter's dynamically injected script executes.
    // Bootstrap the same local scripts explicitly when the adapter is not ready yet.
    const cmsBridgeReady = await page.evaluate(() =>
      window.ORIZONT && typeof window.ORIZONT.refresh === "function"
    );
    if (!cmsBridgeReady) {
      const baseContentReady = await page.evaluate(() => Boolean(window.ORIZONT));
      if (!baseContentReady) {
        await page.addScriptTag({ url: "http://127.0.0.1:" + PORT + "/orizont-content.js" });
      }
      await page.evaluate(() => new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "/cms/orizont-cms.js";
        script.setAttribute("data-project-id", "bbf8md42");
        script.setAttribute("data-dataset", "production");
        const timeout = window.setTimeout(() => {
          script.remove();
          reject(new Error("Timed out loading the local Sanity CMS adapter during prerender."));
        }, 20000);
        script.onload = () => { window.clearTimeout(timeout); resolve(true); };
        script.onerror = () => {
          window.clearTimeout(timeout);
          reject(new Error("Could not load the local Sanity CMS adapter during prerender."));
        };
        document.head.appendChild(script);
      }));
      console.log("SEO prerender: CMS adapter loaded explicitly.");
    }
    try {
      await page.waitForFunction(
        () => window.ORIZONT && typeof window.ORIZONT.refresh === "function",
        { timeout: 60000 }
      );
    } catch (error) {
      const diagnostics = await page.evaluate(() => ({
        orizontExists: Boolean(window.ORIZONT),
        source: window.ORIZONT && window.ORIZONT.source || null,
        loadType: typeof (window.ORIZONT && window.ORIZONT.load),
        refreshType: typeof (window.ORIZONT && window.ORIZONT.refresh),
        cmsScriptPresent: Array.from(document.scripts).some(script => /cms\/orizont-cms\.js/.test(script.src)),
        cmsScriptUrls: Array.from(document.scripts).map(script => script.src).filter(Boolean).filter(src => /orizont|cms/i.test(src))
      }));
      console.error("SEO prerender CMS adapter diagnostics:", diagnostics);
      throw error;
    }
    await page.evaluate(async () => {
      await window.ORIZONT.refresh();
      // The CMS refresh can finish before the root component has subscribed to
      // its first content-change event. Re-emit the current data so the menu
      // component recalculates its render values before the SEO snapshot.
      window.dispatchEvent(new CustomEvent("orizont-content-change", {
        detail: window.ORIZONT.load()
      }));
      return true;
    });
    try {
      await page.waitForFunction(() => {
        const root = document.querySelector("#dc-root");
        const menu = root && root.querySelector("#meniu-complet");
        const content = window.ORIZONT && window.ORIZONT.load();
        if (!menu || !content || !Array.isArray(content.menu)) return false;
        const expectedItems = content.menu
          .filter(category => !category.hidden)
          .reduce((total, category) => total + (category.items || []).filter(item => !item.hidden).length, 0);
        const renderedItems = menu.querySelectorAll('[data-r="menucols"] > div').length;
        return expectedItems > 0 && renderedItems >= expectedItems;
      }, { timeout: 60000 });
    } catch (error) {
      const diagnostics = await page.evaluate(() => {
        const root = document.querySelector("#dc-root");
        const menu = root && root.querySelector("#meniu-complet");
        const content = window.ORIZONT && window.ORIZONT.load();
        const categories = Array.isArray(content?.menu)
          ? content.menu.filter(category => !category.hidden)
          : [];
        const expectedItems = categories.reduce(
          (total, category) => total + (category.items || []).filter(item => !item.hidden).length,
          0
        );
        return {
          rootExists: Boolean(root),
          menuExists: Boolean(menu),
          contentLoaded: Boolean(content),
          categoryCount: categories.length,
          expectedItems,
          renderedItems: menu ? menu.querySelectorAll('[data-r="menucols"] > div').length : 0,
          rootTextCharacters: (root?.innerText || "").trim().length
        };
      });
      console.error("SEO prerender menu hydration diagnostics:", diagnostics);
      throw error;
    }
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
