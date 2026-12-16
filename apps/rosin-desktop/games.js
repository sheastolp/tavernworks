// Which game is Sheamus playing on this PC? (main.js asks every few seconds; rosin/rosin-game.js labels auto clips with it)
//
// main.js hands this a list of the programs that have a window open, with where each was started from and its window
// title, the same as Task Manager's "Open file location", plus which one is in front. A game is a program started from
// a game library: Steam (steamapps\common\<game>), the Epic Games launcher, GOG, the Xbox app, itch.io, EA, Ubisoft,
// Battle.net, Riot, Amazon. The game's name is its library folder's name ("Dying Light"), tidied, or a known name.
// Nothing here opens, reads or changes a game, its files or its memory: it only looks at those paths as text.

// Library folders: the folder right after the matched part is the game's own folder.
const LIBRARIES = [
  [/\\steamapps\\common\\([^\\]+)\\/i, "Steam"],
  [/\\Epic Games\\([^\\]+)\\/i, "Epic Games"],
  [/\\GOG Galaxy\\Games\\([^\\]+)\\/i, "GOG"],
  [/\\GOG Games\\([^\\]+)\\/i, "GOG"],
  [/\\XboxGames\\([^\\]+)\\/i, "Xbox"],
  [/\\itch\\apps\\([^\\]+)\\/i, "itch.io"],
  [/\\EA Games\\([^\\]+)\\/i, "EA"],
  [/\\Electronic Arts\\([^\\]+)\\/i, "EA"],
  [/\\Ubisoft Game Launcher\\games\\([^\\]+)\\/i, "Ubisoft"],
  [/\\Riot Games\\([^\\]+)\\/i, "Riot"],
  [/\\Amazon Games\\Library\\([^\\]+)\\/i, "Amazon"],
  [/\\(?:Program Files(?: \(x86\))?)\\(Overwatch|Diablo IV|Diablo III|World of Warcraft|Hearthstone|StarCraft II|Call of Duty)\\/i, "Battle.net"],
];

// Things that live in a game library or launch from one but aren't a game being played: tools, overlays, desktop pets,
// launchers, crash reporters and installers. Folder names (any case, spaces or underscores) and program names.
const NOT_GAMES = /^(?:steamworks shared|steam controller configs|steamvr|wallpaper engine|lossless scaling|obs studio|soundpad|voicemod|vtube studio|vseeface|veadotube.*|bongo cat|desktop mate|virtual desktop|fpsmonitor|msi afterburner|rtss|rivatuner.*|playnite|launchbox|medal|streamlabs.*|elgato.*|discord|spacewar|blender|aseprite|krita|rpg maker.*|ue4 prerequisites|ue prerequisites|directx|launcher|epic online services|battle\.net|riot client|ea app|ubisoft connect)$/i;
const NOT_GAME_EXES = /^(?:unitycrashhandler(?:32|64)?|crashreport\w*|crashpad_handler|crs-handler|easyanticheat\w*|beservice\w*|start_protected_game|eaanticheat\w*|steamerrorreporter\w*|steamwebhelper|epicgameslauncher|epicwebhelper|galaxyclient|galaxyclienthelper|xboxpcapp|gamingservices\w*|vc_redist\.\w+|dxsetup|ue4prereqsetup\w*|ueprereqsetup\w*|cefsharp\.browsersubprocess|qtwebengineprocess|riotclientservices|riotclientux\w*|battle\.net|agent|eadesktop|eabackgroundservice|upc|uplaywebcore|amazongames\w*|wallpaper(?:32|64)|vtube studio|lossless ?scaling|obs(?:32|64))\.exe$/i;

// Known games, by program name, where the folder name isn't the nicest name (or the game runs from elsewhere).
const KNOWN = [
  [/^dyinglightgame\.exe$/i, "Dying Light"],
  [/^dyinglightgame_x64_rwdi\.exe$/i, "Dying Light 2"],
  [/^dyinglightgame_thebeast_x64_rwdi\.exe$/i, "Dying Light: The Beast"],
  [/^fortniteclient-win64-shipping(?:_eac_eos|_eac|_be)?\.exe$/i, "Fortnite"],
  [/^minecraft\.windows\.exe$/i, "Minecraft Bedrock Edition"],
];
// Folder names that read better another way.
const NICE = { "dying light": "Dying Light", "dying light 2": "Dying Light 2", "dyinglight2": "Dying Light 2", "dying light the beast": "Dying Light: The Beast", fortnite: "Fortnite", fortnitegame: "Fortnite" };

const exeOf = (p) => String(p || "").split(/[\\/]/).pop() || "";
// "Dying_Light" -> "Dying Light"; "HollowKnight" stays; strip trailing version folders and stray spaces.
function tidy(folder) {
  let n = String(folder || "").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  n = n.replace(/\s+(?:v?\d+(?:\.\d+){1,3}|win(?:64|32)?|windows|x64|pc|build)$/i, "").trim();
  const nice = NICE[n.toLowerCase()];
  if (nice) return nice;
  return n.slice(0, 60);
}

// One program -> { name, store, exe } if it's a game, else null.
function gameFromPath(path, title = "") {
  const p = String(path || ""), exe = exeOf(p);
  if (!p || !/\.exe$/i.test(exe) || NOT_GAME_EXES.test(exe)) return null;
  for (const [rx, name] of KNOWN) if (rx.test(exe)) return { name, store: storeOf(p) || "", exe };
  for (const [rx, store] of LIBRARIES) {
    const m = rx.exec(p);
    if (!m) continue;
    const folder = m[1];
    if (NOT_GAMES.test(folder.replace(/[_]+/g, " ").trim())) return null;
    const name = tidy(folder);
    if (!name || NOT_GAMES.test(name)) return null;
    return { name, store, exe };
  }
  return null;
}
function storeOf(p) { for (const [rx, store] of LIBRARIES) if (rx.test(p)) return store; return ""; }

// The list from PowerShell -> the game he's playing, or null. The one in front wins; else the one that started last.
// list: [{ i: pid, p: path, w: window title, t: start time (any number that grows) }], fg: the pid in front.
function pickGame(list, fg) {
  const games = [];
  for (const x of Array.isArray(list) ? list : []) {
    const g = gameFromPath(x && x.p, x && x.w);
    if (g) games.push({ ...g, pid: Number(x.i) || 0, t: Number(x.t) || 0 });
  }
  if (!games.length) return null;
  const front = games.find((g) => g.pid && g.pid === Number(fg));
  const g = front || games.sort((a, b) => b.t - a.t)[0];
  return { name: g.name, store: g.store, exe: g.exe, front: !!front };
}

// The PowerShell that main.js keeps running (hidden): every 8 seconds, one line with the programs that have a window,
// where each was started from, and which is in front. Get-Process is the same list Task Manager shows. For Slay the
// Spire's window, also where its picture is on the screen (r: left, top, width, height in screen pixels).
const PS_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -Namespace RosinW -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p); [StructLayout(LayoutKind.Sequential)] public struct R { public int L; public int T; public int W; public int H; } [StructLayout(LayoutKind.Sequential)] public struct Pt { public int X; public int Y; } [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out R r); [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref Pt p); [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);'
# Real screen pixels, not Windows' scaled guess for a program that doesn't know about display scaling (with 125% or
# 150% scaling, or two screens, the game's spot came out wrong and Rosin flew off the screen).
try { Add-Type -Namespace RosinW -Name D -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr c); [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'
  if (-not [RosinW.D]::SetProcessDpiAwarenessContext([IntPtr](-4))) { [void][RosinW.D]::SetProcessDPIAware() } } catch {}
while ($true) {
  [uint32]$fg = 0
  try { [void][RosinW.U]::GetWindowThreadProcessId([RosinW.U]::GetForegroundWindow(), [ref]$fg) } catch {}
  $l = @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.Path } | ForEach-Object {
    $t = 0; try { $t = $_.StartTime.Ticks } catch {}
    # Slay the Spire's window: where its picture is on the screen, so Rosin's avatar can play over it (spire-moves.js)
    $r = $null
    if ($_.MainWindowTitle -like 'Slay the Spire*') { try {
      $h = $_.MainWindowHandle
      if (-not [RosinW.U]::IsIconic($h)) {
        $c = New-Object RosinW.U+R; $o = New-Object RosinW.U+Pt
        if ([RosinW.U]::GetClientRect($h, [ref]$c) -and [RosinW.U]::ClientToScreen($h, [ref]$o)) { $r = @($o.X, $o.Y, $c.W, $c.H) }
      }
    } catch {} }
    @{ i = $_.Id; p = $_.Path; w = $_.MainWindowTitle; t = $t; r = $r }
  })
  [Console]::Out.WriteLine('ROSINGAMES ' + (ConvertTo-Json -InputObject @{ fg = $fg; l = $l } -Compress -Depth 3))
  [Console]::Out.Flush()
  Start-Sleep -Seconds 8
}
`;
// A line from that script -> { fg, list } or null.
function parseLine(line) {
  const m = /^ROSINGAMES (\{.*\})\s*$/.exec(String(line || ""));
  if (!m) return null;
  try {
    const j = JSON.parse(m[1]);
    let l = j.l;
    if (l && !Array.isArray(l)) l = [l];   // PowerShell writes a list of one as the thing itself
    return { fg: Number(j.fg) || 0, list: Array.isArray(l) ? l : [] };
  } catch { return null; }
}

// Where Slay the Spire's picture is on the screen, from a line's list: { x, y, width, height } in screen pixels, or null.
function spireRect(list) {
  for (const it of Array.isArray(list) ? list : []) {
    const r = it && Array.isArray(it.r) ? it.r.map(Number) : null;
    if (r && r.length === 4 && r.every(Number.isFinite) && r[2] >= 200 && r[3] >= 150) return { x: r[0], y: r[1], width: r[2], height: r[3] };
  }
  return null;
}

module.exports = { gameFromPath, pickGame, parseLine, spireRect, PS_SCRIPT, tidy };
