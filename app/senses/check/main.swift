// 见 `check.sh`。参数是一个空文件夹，各自在里面搭假的。
import AppKit

var wrong: [String] = []
func expect(_ what: String, _ ok: Bool) { if !ok { wrong.append(what) } }

let base = URL(fileURLWithPath: CommandLine.arguments[1]).resolvingSymlinksInPath().path
do {
    checkVersions()
    try checkAlmanac()
    try checkGauge()
    checkTerminals()
    checkSound()
    checkPrompter()
    try checkRecording(base + "/sound")
    try checkMeasuring(base + "/hands")
    checkTyping()
    checkKeyRules()
    checkFinderKeys()
    checkMouseRules()
    checkInputLock()
    try checkReverting(base + "/input")
    drawGuards(base + "/hands")
    checkTalk()
    try checkLinks(base + "/links")
    checkDrawing(base + "/hands")
    checkStaging(base + "/stage")
    checkIsland()
    checkShelf()
    checkElements()
    checkReading()
    checkSwitcher(base + "/switcher")
    checkHints()
    checkLight()
    try checkDisplays(base + "/displays")
    checkSpaces()
    try checkKeySounds(base + "/keys")
    try checkScreen(base + "/screen")
    if CommandLine.arguments.count > 3, CommandLine.arguments[2] == "draw" { try drawIsland(URL(fileURLWithPath: CommandLine.arguments[3]), "zh"); try drawSwitcher(URL(fileURLWithPath: CommandLine.arguments[3])); try drawHints(URL(fileURLWithPath: CommandLine.arguments[3])); try drawScreenMark(URL(fileURLWithPath: CommandLine.arguments[3])) }
    checkSettingsLinks()
    try checkPapers(base + "/papers")
    try checkRemoving(base + "/apps")
    try checkInstalling(base + "/install")
    try checkMaking(base + "/files")
    try checkSheets(base + "/files")
    try checkFilms(base + "/files")
    try checkVolumes(base + "/volumes")
} catch { wrong.append("\(error)") }
print(wrong.isEmpty ? "都对" : wrong.joined(separator: "\n"))
exit(wrong.isEmpty ? 0 : 1)
