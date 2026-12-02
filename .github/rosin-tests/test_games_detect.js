// Which game the Rosin Windows app says Sheamus is playing (apps/rosin-desktop/games.js), from the list of programs
// with a window that PowerShell gives it: Steam, Epic, GOG, Xbox and itch.io games by their library folder, Dying Light
// by name, tools and launchers left out, the game in front first. Plain Node, no Windows needed: node test_games_detect.js
const G = require("../../apps/rosin-desktop/games.js");
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? (pass++, console.log("PASS", n)) : (fail++, console.log("FAIL", n, JSON.stringify(x))); };
const name = (p) => G.gameFromPath(p)?.name || null;

ok(name("D:\\SteamLibrary\\steamapps\\common\\Dying Light\\DyingLightGame.exe") === "Dying Light", "Dying Light on Steam");
ok(G.gameFromPath("C:\\Program Files (x86)\\Steam\\steamapps\\common\\Dying Light\\DyingLightGame.exe")?.store === "Steam", "it says Steam");
ok(name("C:\\Program Files (x86)\\Steam\\steamapps\\common\\Dying Light 2\\ph\\work\\bin\\x64\\DyingLightGame_x64_rwdi.exe") === "Dying Light 2", "Dying Light 2");
ok(name("E:\\Games\\steamapps\\common\\Dying Light The Beast\\ph_ft\\work\\bin\\x64\\SomeName.exe") === "Dying Light: The Beast", "Dying Light: The Beast by its folder");
ok(name("C:\\Program Files (x86)\\Steam\\steamapps\\common\\Hollow Knight\\hollow_knight.exe") === "Hollow Knight", "a little Steam game by its folder");
ok(name("C:\\Program Files (x86)\\Steam\\steamapps\\common\\Vampire_Survivors\\VampireSurvivors.exe") === "Vampire Survivors", "underscores tidied");
ok(name("C:\\Program Files\\Epic Games\\Fortnite\\FortniteGame\\Binaries\\Win64\\FortniteClient-Win64-Shipping.exe") === "Fortnite", "Fortnite");
ok(name("C:\\Program Files\\Epic Games\\RocketLeague\\Binaries\\Win64\\RocketLeague.exe") === "RocketLeague", "an Epic game by its folder");
ok(name("C:\\GOG Games\\Stardew Valley\\Stardew Valley.exe") === "Stardew Valley", "GOG");
ok(name("C:\\XboxGames\\Grounded\\Content\\Maine-WinGDK-Shipping.exe") === "Grounded", "Xbox app");
ok(name("D:\\XboxGames\\Chained Beasts\\Content\\ChainedBeasts.exe") === "Chained Beasts", "an Xbox app game on another drive (Chained Beasts)");
ok(name("C:\\Users\\S\\AppData\\Roaming\\itch\\apps\\tiny-rogue\\TinyRogue.exe") === "tiny-rogue", "itch.io");
ok(name("C:\\Users\\S\\AppData\\Local\\Packages\\x\\Minecraft.Windows.exe") === "Minecraft Bedrock Edition", "Minecraft Bedrock by name");

ok(name("C:\\Program Files (x86)\\Steam\\steamapps\\common\\wallpaper_engine\\wallpaper64.exe") === null, "Wallpaper Engine isn't a game");
ok(name("C:\\Program Files (x86)\\Steam\\steamapps\\common\\VTube Studio\\VTube Studio.exe") === null, "VTube Studio isn't a game");
ok(name("C:\\Program Files (x86)\\Steam\\steamapps\\common\\Lossless Scaling\\LosslessScaling.exe") === null, "Lossless Scaling isn't a game");
ok(name("C:\\Program Files (x86)\\Steam\\steamapps\\common\\Hollow Knight\\UnityCrashHandler64.exe") === null, "a crash handler isn't the game");
ok(name("C:\\Program Files (x86)\\Epic Games\\Launcher\\Portal\\Binaries\\Win64\\EpicGamesLauncher.exe") === null, "the Epic launcher isn't a game");
ok(name("C:\\Program Files (x86)\\Steam\\steam.exe") === null, "Steam itself isn't a game");
ok(name("C:\\Program Files\\obs-studio\\bin\\64bit\\obs64.exe") === null, "OBS isn't a game");
ok(name("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe") === null, "Chrome isn't a game");
ok(name("") === null && name(null) === null, "no path, no game");

// Picking one: the game in front wins, else the one started last.
const list = [
  { i: 10, p: "C:\\Program Files (x86)\\Steam\\steamapps\\common\\Hollow Knight\\hollow_knight.exe", w: "Hollow Knight", t: 100 },
  { i: 20, p: "D:\\SteamLibrary\\steamapps\\common\\Dying Light\\DyingLightGame.exe", w: "Dying Light", t: 50 },
  { i: 30, p: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", w: "Twitch", t: 200 },
];
ok(G.pickGame(list, 20)?.name === "Dying Light" && G.pickGame(list, 20).front === true, "the one in front wins");
ok(G.pickGame(list, 30)?.name === "Hollow Knight", "Chrome in front: the game started last", G.pickGame(list, 30));
ok(G.pickGame([list[2]], 30) === null, "no game running: none");
ok(G.pickGame(null, 0) === null, "nothing at all: none");

// PowerShell's line.
const line = 'ROSINGAMES ' + JSON.stringify({ fg: 20, l: list });
ok(G.parseLine(line)?.list.length === 3 && G.parseLine(line).fg === 20, "reads PowerShell's line");
ok(G.parseLine('ROSINGAMES {"fg":5,"l":{"i":5,"p":"C:\\\\x\\\\steamapps\\\\common\\\\Celeste\\\\Celeste.exe","w":"Celeste","t":1}}')?.list.length === 1, "a list of one written as one thing");
ok(G.pickGame(G.parseLine('ROSINGAMES {"fg":5,"l":{"i":5,"p":"C:\\\\x\\\\steamapps\\\\common\\\\Celeste\\\\Celeste.exe","w":"Celeste","t":1}}').list, 5)?.name === "Celeste", "and picks it");
ok(G.parseLine("hello") === null && G.parseLine("ROSINGAMES {bad") === null, "other lines are ignored");
ok(/Get-Process/.test(G.PS_SCRIPT) && !/ReadProcessMemory|OpenProcess\(|Set-Content|Remove-Item/i.test(G.PS_SCRIPT), "the script only lists programs");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
