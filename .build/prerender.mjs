import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { createReadStream } from "node:fs";
import puppeteer from "puppeteer-core";
import chromium from "@sparticuz/chromium";
import { generateMenuCategoryPages } from "./menu-category-pages.mjs";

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
    // The runtime injects scripts declared inside <helmet> asynchronously. A late
    // execution of orizont-content.js can overwrite the CMS bridge on window.ORIZONT.
    // Remove both managed script tags, then load the local baseline and CMS adapter
    // sequentially so the CMS bridge is guaranteed to be the final owner.
    await page.evaluate(() => {
      Array.from(document.scripts).forEach(script => {
        if (script.src.includes("orizont-content.js") ||
            script.src.includes("/cms/orizont-cms.js")) {
          script.remove();
        }
      });
    });
    const loadLocalScript = (src, attributes = {}) => page.evaluate(({ src, attributes }) =>
      new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = src;
        Object.entries(attributes).forEach(([name, value]) => script.setAttribute(name, value));
        const timeout = window.setTimeout(() => {
          script.remove();
          reject(new Error("Timed out loading " + src + " during prerender."));
        }, 20000);
        script.onload = () => { window.clearTimeout(timeout); resolve(true); };
        script.onerror = () => {
          window.clearTimeout(timeout);
          reject(new Error("Could not load " + src + " during prerender."));
        };
        document.head.appendChild(script);
      }), { src, attributes });
    await loadLocalScript("/orizont-content.js");
    await loadLocalScript("/cms/orizont-cms.js", {
      "data-project-id": "bbf8md42",
      "data-dataset": "production"
    });
    await page.waitForFunction(
      () => window.ORIZONT &&
        window.ORIZONT.source === "cms" &&
        typeof window.ORIZONT.load === "function" &&
        typeof window.ORIZONT.refresh === "function",
      { timeout: 20000 }
    );
    console.log("SEO prerender: CMS adapter initialized after local content baseline.");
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
      const content = window.ORIZONT && window.ORIZONT.load();
      return {
        html: root.innerHTML,
        headAssets,
        textLength: text.length,
        heading: heading.textContent.trim(),
        menu: content && Array.isArray(content.menu) ? content.menu : [],
        galleries: content && content.galerii ? content.galerii : {}
      };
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
    await generateMenuCategoryPages({
      outputDirectory: DIST,
      menu: snapshot.menu,
      galleries: snapshot.galleries
    });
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
