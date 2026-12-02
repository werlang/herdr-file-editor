/**
 * Returns the new workspace-relative path for a tree move, or null for a no-op.
 * @param {string} source - Workspace-relative entry path.
 * @param {string} folder - Workspace-relative destination, empty at the root.
 * @returns {string | null}
 */
export function treeMoveDestination(source, folder) {
  const slash = source.lastIndexOf("/");
  const parent = slash < 0 ? "" : source.slice(0, slash);
  if (parent === folder || pathIsWithin(folder, source)) return null;
  const name = source.slice(slash + 1);
  return folder ? `${folder}/${name}` : name;
}

/**
 * Matches an entry itself or any descendant at a path component boundary.
 * @param {string} path
 * @param {string} entry
 */
export function pathIsWithin(path, entry) {
  return path === entry || path.startsWith(`${entry}/`);
}

/**
 * Builds a transfer command with literal paths. Copies are staged on the
 * destination volume so incomplete copies are never published into the tree.
 * @param {"copy" | "move"} operation
 * @param {string} source - Absolute source path on the host that executes the command.
 * @param {string} folder - Absolute destination directory on that host.
 * @param {string | null | undefined} platform
 * @returns {[string, string[]]}
 */
export function fileDropCommand(operation, source, folder, platform) {
  if (platform === "windows") {
    const script = [
      "$ErrorActionPreference = 'Stop'",
      "$source = Get-Item -LiteralPath $args[0] -Force",
      "$folder = Get-Item -LiteralPath $args[1] -Force",
      "if (-not $folder.PSIsContainer) { throw 'Drop destination is not a folder' }",
      "$target = [IO.Path]::Combine($folder.FullName, $source.Name)",
      "if (Test-Path -LiteralPath $target) { throw 'An item with that name already exists' }",
      "if ($source.PSIsContainer -and $folder.FullName.StartsWith($source.FullName.TrimEnd('\\') + '\\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Cannot drop a folder into itself' }",
      "$staging = $null",
      "try {",
      ...(operation === "copy" ? [
        "$staging = [IO.Directory]::CreateDirectory([IO.Path]::Combine($folder.FullName, '.file-editor-drop.' + [Guid]::NewGuid()))",
        "$copy = [IO.Path]::Combine($staging.FullName, $source.Name)",
        "Copy-Item -LiteralPath $source.FullName -Destination $copy -Recurse -Force",
        "$source = Get-Item -LiteralPath $copy -Force",
      ] : []),
      // The .NET move APIs take an exact destination and fail on collision.
      "if ($source.PSIsContainer) { [IO.Directory]::Move($source.FullName, $target) } else { [IO.File]::Move($source.FullName, $target) }",
      "} finally { if ($staging) { Remove-Item -LiteralPath $staging.FullName -Recurse -Force } }",
    ].join("\n");
    const quote = (path) => `'${path.replace(/['‘’‚‛]/g, "$&$&")}'`;
    return ["powershell", ["-NoProfile", "-Command", `& { ${script} } ${quote(source)} ${quote(folder)}`]];
  }

  const script = `
set -e
source=$1
folder=$(CDPATH= cd -P -- "$2" && pwd -P)
name=\${source##*/}
target="$folder/$name"
fail() { printf '%s\\n' "$1" >&2; exit 1; }
[ -n "$name" ] && [ "$name" != . ] && [ "$name" != .. ] || fail 'Invalid file name'
if [ -d "$source" ] && [ ! -L "$source" ]; then
  origin=$(CDPATH= cd -P -- "$source" && pwd -P)
  case "$folder/" in "$origin/"*) fail 'Cannot drop a folder into itself' ;; esac
fi
if [ -e "$target" ] || [ -L "$target" ]; then
  fail 'An item with that name already exists'
fi
${operation === "copy" ? `
staging=$(mktemp -d "$folder/.file-editor-drop.XXXXXXXX")
trap 'rm -rf -- "$staging"' EXIT
trap 'exit 1' HUP INT TERM
cp -pPR -- "$source" "$staging/$name"
source="$staging/$name"
` : ""}
mv -n -- "$source" "$folder/"
if [ -e "$source" ] || [ -L "$source" ]; then
  fail 'An item with that name already exists'
fi
`;
  return ["sh", ["-c", script, "file-drop", source, folder]];
}
