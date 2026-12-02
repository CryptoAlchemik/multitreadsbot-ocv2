import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const defaultRepoRoot = path.resolve(__dirname, "..");
const defaultWikiDir = path.resolve(defaultRepoRoot, "wiki");

const FRONTMATTER_EXEMPT = new Set([
  "log.md",
  "raw/SOURCE-SNAPSHOT.md",
]);

const ORPHAN_EXEMPT = new Set([
  "index.md",
  "overview.md",
  "log.md",
  "raw/SOURCE-SNAPSHOT.md",
]);

export function parseFrontmatter(content) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  if (!match) return null;
  const yamlText = match[1];
  const fields = {};
  const lines = yamlText.split(/\r?\n/);
  let currentKey = null;
  let currentArray = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const itemMatch = line.match(/^\s+-\s+(.+)$/);
    if (itemMatch && currentKey && currentArray) {
      currentArray.push(itemMatch[1].trim().replace(/^['"]|['"]$/g, ""));
      continue;
    }

    const kvMatch = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
    if (kvMatch) {
      currentKey = kvMatch[1];
      const rawVal = kvMatch[2].trim();
      if (rawVal.startsWith("[") && rawVal.endsWith("]")) {
        const inner = rawVal.slice(1, -1).trim();
        fields[currentKey] = inner
          ? inner
              .split(",")
              .map((s) => s.trim().replace(/^['"]|['"]$/g, ""))
              .filter(Boolean)
          : [];
        currentArray = null;
      } else if (rawVal === "") {
        currentArray = [];
        fields[currentKey] = currentArray;
      } else {
        fields[currentKey] = rawVal.replace(/^['"]|['"]$/g, "");
        currentArray = null;
      }
    }
  }
  return { fields, body: content.slice(match[0].length) };
}

export function isValidDate(dateStr) {
  if (typeof dateStr !== "string") return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return false;
  const [y, m, day] = dateStr.split("-").map(Number);
  return (
    d.getUTCFullYear() === y &&
    d.getUTCMonth() + 1 === m &&
    d.getUTCDate() === day
  );
}

export function stripCode(markdown) {
  // 1. Fenced code blocks ```...``` or ~~~...~~~
  let text = markdown.replace(/^(\s*)(`{3,}|~{3,})[^\r\n]*\r?\n[\s\S]*?^\1\2\s*$/gm, "");
  // 2. HTML <pre> and <code> tags
  text = text.replace(/<(pre|code)\b[\s\S]*?<\/\1>/gi, "");
  // 3. Inline code `...`
  text = text.replace(/`[^`\r\n]*`/g, "");
  return text;
}

export function extractWikilinks(markdown) {
  const stripped = stripCode(markdown);
  const regex = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;
  const links = [];
  let m;
  while ((m = regex.exec(stripped)) !== null) {
    links.push({
      raw: m[0],
      target: m[1].trim(),
      label: m[2] ? m[2].trim() : undefined,
    });
  }
  return links;
}

export function extractMarkdownLinks(markdown) {
  const stripped = stripCode(markdown);
  const regex = /(?<!!)\[([^\]]+)\]\(([^)]+)\)/g;
  const links = [];
  let m;
  while ((m = regex.exec(stripped)) !== null) {
    links.push({
      text: m[1].trim(),
      url: m[2].trim(),
    });
  }
  return links;
}

export function resolveWikilink(target, fromFileRel, wikiDir) {
  let cleanTarget = target.replace(/^\/+/, "").replace(/\.md$/i, "");
  const hashIdx = cleanTarget.indexOf("#");
  if (hashIdx !== -1) {
    cleanTarget = cleanTarget.slice(0, hashIdx);
  }
  if (!cleanTarget) return null;

  const candidates = [
    `${cleanTarget}.md`,
    cleanTarget,
    `${cleanTarget}/index.md`,
  ];

  for (const c of candidates) {
    const full = path.resolve(wikiDir, c);
    if (!isPathInside(wikiDir, full)) continue;
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      return path.relative(wikiDir, full).replace(/\\/g, "/");
    }
  }

  const fromDir = path.dirname(path.join(wikiDir, fromFileRel));
  for (const c of candidates) {
    const full = path.resolve(fromDir, c);
    if (!isPathInside(wikiDir, full)) continue;
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      return path.relative(wikiDir, full).replace(/\\/g, "/");
    }
  }

  return null;
}

function isPathInside(parentDir, candidatePath) {
  const parent = path.resolve(parentDir);
  const candidate = path.resolve(candidatePath);
  return candidate === parent || candidate.startsWith(`${parent}${path.sep}`);
}

export function resolveMarkdownLink(url, fromFileRel, wikiDir) {
  if (
    url.startsWith("http://") ||
    url.startsWith("https://") ||
    url.startsWith("mailto:") ||
    url.startsWith("#")
  ) {
    return { external: true };
  }
  let cleanUrl = url.replace(/^\/+/, "");
  const hashIdx = cleanUrl.indexOf("#");
  if (hashIdx !== -1) {
    cleanUrl = cleanUrl.slice(0, hashIdx);
  }
  if (!cleanUrl) return { external: true };

  const candidates = [
    cleanUrl,
    `${cleanUrl}.md`,
    `${cleanUrl}/index.md`,
  ];

  for (const c of candidates) {
    const full = path.resolve(wikiDir, c);
    if (!isPathInside(wikiDir, full)) continue;
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      return { resolved: path.relative(wikiDir, full).replace(/\\/g, "/") };
    }
  }

  const fromDir = path.dirname(path.join(wikiDir, fromFileRel));
  for (const c of candidates) {
    const full = path.resolve(fromDir, c);
    if (!isPathInside(wikiDir, full)) continue;
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      return { resolved: path.relative(wikiDir, full).replace(/\\/g, "/") };
    }
  }

  return { notFound: true };
}

function collectMdFiles(dir, baseDir = dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectMdFiles(fullPath, baseDir));
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      const relPath = path.relative(baseDir, fullPath).replace(/\\/g, "/");
      results.push({ fullPath, relPath });
    }
  }
  return results;
}

export function checkWiki({ wikiDir = defaultWikiDir, repoRoot = defaultRepoRoot } = {}) {
  const errors = [];
  const warnings = [];

  if (!fs.existsSync(wikiDir)) {
    return {
      errors: [`Wiki directory does not exist: ${wikiDir}`],
      warnings: [],
      checkedPages: 0,
    };
  }

  const allFiles = collectMdFiles(wikiDir);
  const contentFiles = allFiles.filter((f) => f.relPath !== "_sidebar.md");
  const contentPaths = new Set(contentFiles.map((f) => f.relPath));
  const referencedPages = new Set();

  // 1. Check sidebar
  const sidebarPath = path.join(wikiDir, "_sidebar.md");
  if (!fs.existsSync(sidebarPath)) {
    errors.push("Missing required sidebar navigation file: wiki/_sidebar.md");
  } else {
    const sidebarContent = fs.readFileSync(sidebarPath, "utf-8");
    const sidebarLinks = extractMarkdownLinks(sidebarContent);
    for (const link of sidebarLinks) {
      const res = resolveMarkdownLink(link.url, "_sidebar.md", wikiDir);
      if (res.notFound) {
        errors.push(`Broken sidebar link in _sidebar.md: "${link.url}" (target not found)`);
      } else if (res.resolved) {
        referencedPages.add(res.resolved);
      }
    }
  }

  // 2. Check each content file
  for (const file of contentFiles) {
    const content = fs.readFileSync(file.fullPath, "utf-8");
    const isFrontmatterExempt = FRONTMATTER_EXEMPT.has(file.relPath);

    if (!isFrontmatterExempt) {
      const parsed = parseFrontmatter(content);
      if (!parsed) {
        errors.push(`Missing or invalid YAML frontmatter in ${file.relPath}`);
      } else {
        const { fields } = parsed;

        if (!fields.title || typeof fields.title !== "string" || !fields.title.trim()) {
          errors.push(`Missing or empty required frontmatter "title" in ${file.relPath}`);
        }

        if (!fields.type || typeof fields.type !== "string" || !fields.type.trim()) {
          errors.push(`Missing or empty required frontmatter "type" in ${file.relPath}`);
        }

        if (
          !fields.tags ||
          !Array.isArray(fields.tags) ||
          fields.tags.length === 0 ||
          fields.tags.some((t) => typeof t !== "string" || !t.trim())
        ) {
          errors.push(`Missing or invalid required frontmatter "tags" in ${file.relPath}`);
        }

        if (!fields.updated || !isValidDate(fields.updated)) {
          errors.push(
            `Missing or invalid required frontmatter "updated" date (expected YYYY-MM-DD) in ${file.relPath}: received "${fields.updated}"`
          );
        }

        // Validate declared source paths if any
        const declaredSources = [];
        if (fields.source && typeof fields.source === "string") {
          declaredSources.push(fields.source);
        }
        if (Array.isArray(fields.sources)) {
          declaredSources.push(...fields.sources);
        }
        for (const src of declaredSources) {
          const resolvedSrc = path.resolve(repoRoot, src);
          if (!isPathInside(repoRoot, resolvedSrc)) {
            errors.push(`Declared source path escapes repository in ${file.relPath}: "${src}"`);
          } else if (!fs.existsSync(resolvedSrc)) {
            errors.push(
              `Declared source path not found in ${file.relPath}: "${src}" (resolved to ${resolvedSrc})`
            );
          }
        }
      }
    }

    // Check wikilinks
    const wikilinks = extractWikilinks(content);
    for (const wl of wikilinks) {
      const resolved = resolveWikilink(wl.target, file.relPath, wikiDir);
      if (!resolved) {
        errors.push(
          `Broken wikilink in ${file.relPath}: "[[${wl.target}]]" (target not found in wiki)`
        );
      } else {
        referencedPages.add(resolved);
      }
    }

    // Check inline markdown links
    const mdLinks = extractMarkdownLinks(content);
    for (const link of mdLinks) {
      const res = resolveMarkdownLink(link.url, file.relPath, wikiDir);
      if (res.resolved) {
        referencedPages.add(res.resolved);
      } else if (res.notFound) {
        errors.push(
          `Broken markdown link in ${file.relPath}: "${link.url}" (target not found)`
        );
      }
    }
  }

  // 3. Check orphan pages
  for (const relPath of contentPaths) {
    if (ORPHAN_EXEMPT.has(relPath)) continue;
    if (!referencedPages.has(relPath)) {
      errors.push(
        `Orphan page detected: "${relPath}" has no incoming links from _sidebar.md, index.md, or other pages`
      );
    }
  }

  return {
    errors,
    warnings,
    checkedPages: contentFiles.length,
  };
}

export function runSelfTest() {
  const scratchDir = fs.existsSync("/var/opt/opencode-scratch")
    ? "/var/opt/opencode-scratch"
    : defaultRepoRoot;
  const testDir = path.join(scratchDir, `wiki-self-test-${Date.now()}`);

  try {
    fs.mkdirSync(testDir, { recursive: true });
    const testWiki = path.join(testDir, "wiki");
    fs.mkdirSync(testWiki, { recursive: true });

    // Fixture with errors:
    // 1. Missing frontmatter in page1.md
    // 2. Broken wikilink in overview.md -> [[missing-page]]
    // 3. Broken date in page2.md -> 2026-02-31
    // 4. Broken source in page2.md -> non-existent-source.ts
    // 5. Broken sidebar link -> missing-doc.md
    // 6. Orphan page -> orphan.md

    fs.writeFileSync(
      path.join(testWiki, "_sidebar.md"),
      "- [Overview](overview.md)\n- [Page 2](page2.md)\n- [Missing](missing-doc.md)\n"
    );

    fs.writeFileSync(
      path.join(testWiki, "overview.md"),
      `---\ntitle: Overview\ntype: overview\ntags: [overview]\nupdated: 2026-11-26\n---\n\nLink to [[missing-page]] and [[page1]].\n`
    );

    fs.writeFileSync(
      path.join(testWiki, "page1.md"),
      `No frontmatter here.\n`
    );

    fs.writeFileSync(
      path.join(testWiki, "page2.md"),
      `---\ntitle: Page 2\ntype: doc\ntags: [doc]\nupdated: 2026-02-31\nsources: [non-existent-source.ts, ../outside.md]\n---\n\nContent.\n`
    );

    fs.writeFileSync(
      path.join(testWiki, "orphan.md"),
      `---\ntitle: Orphan Page\ntype: doc\ntags: [orphan]\nupdated: 2026-11-26\n---\n\nNo incoming links.\n`
    );

    fs.writeFileSync(path.join(testDir, "outside.md"), "not a wiki page\n");
    fs.writeFileSync(
      path.join(testWiki, "assets.md"),
      [
        "---",
        "title: Assets",
        "type: doc",
        "tags: [assets]",
        "updated: 2026-11-26",
        "---",
        "",
        "![image](image.png)",
        "[escape](../outside.md)",
        "[[../outside]]",
        "```c++",
        "[[missing-cpp-code]]",
        "```",
        "~~~typescript:sample.ts",
        "[[missing-tilde-code]]",
        "~~~",
        "",
      ].join("\n")
    );

    const result = checkWiki({ wikiDir: testWiki, repoRoot: testDir });

    const expectedPatterns = [
      /Missing or invalid YAML frontmatter in page1\.md/,
      /Broken wikilink in overview\.md: "\[\[missing-page\]\]"/,
      /Missing or invalid required frontmatter "updated" date.*2026-02-31/,
      /Declared source path not found in page2\.md/,
      /Declared source path escapes repository in page2\.md: "\.\.\/outside\.md"/,
      /Broken sidebar link in _sidebar\.md: "missing-doc\.md"/,
      /Orphan page detected: "orphan\.md"/,
      /Broken wikilink in assets\.md: "\[\[\.\.\/outside\]\]"/,
      /Broken markdown link in assets\.md: "\.\.\/outside\.md"/,
    ];

    const missingErrors = [];
    for (const pat of expectedPatterns) {
      if (!result.errors.some((e) => pat.test(e))) {
        missingErrors.push(`Expected checker to detect error matching: ${pat}`);
      }
    }

    if (missingErrors.length > 0) {
      throw new Error(`Self-test failed:\n${missingErrors.join("\n")}`);
    }

    if (result.errors.some((error) => /missing-cpp-code|missing-tilde-code|image\.png/.test(error))) {
      throw new Error("Self-test failed: code examples or image assets were parsed as wiki links");
    }

    return { success: true, detectedErrorCount: result.errors.length };
  } finally {
    try {
      fs.rmSync(testDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  if (process.argv.includes("--self-test")) {
    console.log("Running check-wiki unit fixture self-tests...");
    const selfTestRes = runSelfTest();
    console.log(
      `Self-test PASSED: detected ${selfTestRes.detectedErrorCount} intentional fixture defects and ignored code/image examples.`
    );
    process.exit(0);
  }

  const customDir = process.argv.slice(2).find((arg) => !arg.startsWith("--"));
  const targetWikiDir = customDir ? path.resolve(customDir) : defaultWikiDir;

  console.log(`Checking wiki integrity at: ${targetWikiDir}`);
  const result = checkWiki({ wikiDir: targetWikiDir, repoRoot: defaultRepoRoot });

  if (result.errors.length > 0) {
    console.error(`\nFound ${result.errors.length} wiki validation error(s):`);
    for (const err of result.errors) {
      console.error(`  - ❌ ${err}`);
    }
    process.exit(1);
  }

  console.log(
    `✅ Checked ${result.checkedPages} wiki content pages (plus _sidebar.md). All frontmatter, dates, links, sources, and orphan checks passed.`
  );
  process.exit(0);
}
