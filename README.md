# Filtered File Exporter

This tool exports files selected by an XML config into an output directory.

## Prerequisites

- Node.js (v18+ recommended)
- npm

## Config XML

The config XML must look like this:

```xml
<FileFilter>
    <Includes>
        <Pattern>dist/**/*</Pattern>
    </Includes>
    <Excludes>
        <Pattern>**/*.exe</Pattern>
    </Excludes>
</FileFilter>
```

Notes:

- `Includes/Pattern` is required and must contain at least one pattern.
- `Excludes/Pattern` is optional.
- Patterns are globby-compatible and are interpreted relative to `--input`.
- `..` path segments are not allowed in patterns (prevents escaping the `--input` root).

## Usage

### Build Windows exe

From this folder:

```bash
npm run build:win
```

Output:

- `dist/filterexport.exe`

### Install (local)

From this folder:

```bash
npm install
```

Run:

```bash
node ./index.js -i <inputRoot> -c <config.xml> -o <outputDir> -y
```

### Install (global)

If you want the `filterexport` command to be available system-wide:

```bash
npm install -g .
```

Then run:

```bash
filterexport -i <inputRoot> -c <config.xml> -o <outputDir> -y
```

## Options

- `-i, --input <path>`: Input root (default: current working directory)
- `-c, --config <file>`: Config XML path (required)
- `-o, --output <path>`: Output folder (required)
- `-y, --yes`: If the output folder is not empty, delete its contents without prompting
- `-p, --preview`: Dry-run. Print the files that would be copied, but do not modify the output folder
- `--dry-run`: Alias of `--preview`
- `-h, --help`: Show help

## Behavior

- If the output folder contains files, the tool deletes only the folder contents (not the folder itself), which helps when `--output` is a symlink/junction.
- In `--preview` mode, the tool does not delete/modify the output folder and does not copy any files (it only prints selected paths and warnings).

