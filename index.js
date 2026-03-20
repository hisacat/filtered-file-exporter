#!/usr/bin/env node
import { XMLParser } from "fast-xml-parser";
import { globby } from "globby";
import { copyFile, mkdir, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { createInterface } from "node:readline/promises";

/**
 * XML schema:
 * <FileFilter>
 *   <Includes><Pattern>...</Pattern></Includes>
 *   <Excludes><Pattern>...</Pattern></Excludes>
 * </FileFilter>
 */

function asArray(v) {
    if (v === undefined || v === null) return [];
    return Array.isArray(v) ? v : [v];
}

function normalizeGlobPattern(p) {
    const original = String(p).trim();
    p = original;

    if (p.indexOf(':') >= 0) {
        console.error(`Error: Illegal character ':' in glob pattern: ${original}`);
        process.exit(1);
    }
    if (p.startsWith('/')) {
        console.error(`Error: Absolute-like patterns are not allowed. Patterns must be relative to --input.\n  Pattern: ${original}`);
        process.exit(1);
    }
    if (p.indexOf('\\') >= 0) {
        p = p.replaceAll('\\', '/');
        console.warn(`Warning: Use '/' instead of '\\' in the pattern.\n  Original: ${original}\n  Normalized: ${p}`);
    }
    if (p.startsWith('./')) {
        p = p.slice(2);
        console.warn(`Warning: Removing leading './' from pattern.\n  Original: ${original}\n  Normalized: ${p}`);
    }

    if (p.split('/').includes('..')) {
        console.error(`Error: Illegal '..' path segment in glob pattern.`
            + `Patterns must not use parent traversal ('..') and must stay within --input.\n  Pattern: ${original}`
        );
        process.exit(1);
    }

    return p;
}

function isPathInside(childPath, parentPath) {
    const absChild = path.resolve(childPath);
    const absParent = path.resolve(parentPath);

    // Windows paths are case-insensitive in practice.
    const c = absChild.toLowerCase();
    const p = absParent.toLowerCase();
    if (c === p) return true;

    const parentPrefix = p.endsWith(path.sep) ? p : p + path.sep;
    return c.startsWith(parentPrefix);
}

function parseArgs(argv) {
    let inputRoot = process.cwd();
    let configPath;
    let outputDir;
    let yes = false;
    let preview = false;

    for (let i = 2; i < argv.length; i++) {
        const a = argv[i];

        if (a === "-i" || a === "--input") {
            const v = argv[++i];
            if (!v) throw new Error("-i/--input value is required.");
            inputRoot = path.resolve(v);
        } else if (a === "-c" || a === "--config") {
            const v = argv[++i];
            if (!v) throw new Error("-c/--config value is required.");
            configPath = path.resolve(v);
        } else if (a === "-o" || a === "--output") {
            const v = argv[++i];
            if (!v) throw new Error("-o/--output value is required.");
            outputDir = path.resolve(v);
        } else if (a === "-y" || a === "--yes") {
            yes = true;
        } else if (a === "-p" || a === "--preview" || a === "--dry-run") {
            preview = true;
        } else if (a === "-h" || a === "--help") {
            printHelp();
            process.exit(0);
        } else {
            throw new Error(`Unknown argument: ${a} (see --help)`);
        }
    }

    if (!configPath) throw new Error("-c/--config value is required.");
    if (!outputDir) throw new Error("-o/--output value is required.");

    return { inputRoot, configPath, outputDir, yes, preview };
}

function printHelp() {
    console.log(`Filter export — Export files selected by a config XML

Usage:
  node ./index.js [options]

Options:
  -i, --input <path>       Input root (default: current working directory)
  -c, --config <file>     Config XML path (required)
  -o, --output <path>     Output folder (required)
  -y, --yes                Delete the output folder contents without prompting
  -p, --preview            Dry-run: print what would be copied, but do not modify output
  --dry-run                Alias of --preview
  -h, --help               Show help
`);
}

async function loadFileFilterConfig(configPath) {
    const raw = await readFile(configPath, "utf8");
    const parser = new XMLParser({ ignoreAttributes: false, trimValues: true });
    const doc = parser.parse(raw);

    const root = doc?.FileFilter;
    if (!root) throw new Error("Config root element 'FileFilter' is missing.");

    const includes = asArray(root?.Includes?.Pattern).map(normalizeGlobPattern).filter(Boolean);
    const excludes = asArray(root?.Excludes?.Pattern).map(normalizeGlobPattern).filter(Boolean);

    if (includes.length === 0) throw new Error("Includes requires at least one Pattern.");

    return { includes, excludes };
}

async function ensureOutputDirIsEmpty(outputDir, autoYes) {
    // Important: outputDir might be a symlink/junction. We delete its contents,
    // not the folder itself.
    try {
        const entries = await readdir(outputDir, { withFileTypes: true });
        if (entries.length === 0) return;

        const removeEntries = async () => {
            for (const entry of entries) {
                await rm(path.join(outputDir, String(entry.name)), { recursive: true, force: true });
            }
        };

        if (autoYes) {
            await removeEntries();
            return;
        }

        if (!process.stdin.isTTY) {
            throw new Error("Output folder is not empty. Re-run with -y/--yes to allow deleting its contents.");
        }

        const rl = createInterface({ input: process.stdin, output: process.stdout });
        try {
            const answer = (await rl.question(
                "Output folder is not empty. Delete its contents first? (y/N): "
            ))
                .trim()
                .toLowerCase();

            if (answer !== "y" && answer !== "yes") {
                throw new Error("Cancelled by user.");
            }

            await removeEntries();
        } finally {
            rl.close();
        }
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg.includes("ENOENT")) {
            await mkdir(outputDir, { recursive: true });
            return;
        }
        throw e;
    }
}

(async () => {
    try {
        const { inputRoot, configPath, outputDir, yes, preview } = parseArgs(process.argv);

        const { includes, excludes } = await loadFileFilterConfig(configPath);
        if (!preview) {
            await ensureOutputDirIsEmpty(outputDir, yes);
        }

        const paths = await globby(includes, {
            cwd: inputRoot,
            ignore: excludes,
            onlyFiles: true,
            dot: true
        });

        paths.sort();
        for (const rel of paths) {
            const from = path.resolve(inputRoot, rel);
            const to = path.resolve(outputDir, rel);
            console.log(rel);

            // If globby returns a path that escapes the input root (e.g. absolute-like inputs),
            // skip it for safety.
            if (!isPathInside(from, inputRoot)) {
                console.warn(`Warning: An upper-level path was detected and will be skipped: ${rel}`);
                continue;
            }

            if (!isPathInside(to, outputDir)) {
                console.warn(`Warning: A path outside the output directory was detected and will be skipped: ${rel}`);
                continue;
            }

            if (preview) continue;

            await mkdir(path.dirname(to), { recursive: true });
            await copyFile(from, to);
        }
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        console.error(msg);
        process.exitCode = 1;
    }
})();
