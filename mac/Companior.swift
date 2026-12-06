// Companior for Mac. The window is the web app (companior.gdotgear.services/app/, src/pages/companior/app.astro);
// this shell gives it what a browser tab can't have: folders read straight from disk and watched while the window is
// closed, from the moment you log in. The page asks through window.webkit.messageHandlers.companior (see `run`) and
// only ever gets fingerprints back: file contents go disk <-> /api/files from here, never through the page.
// Build: mac/build.sh. Against a local server: open mac/build/Companior.app --args -url http://localhost:8788/app/
import AppKit
import CryptoKit
import ServiceManagement
import WebKit

let base = URL(string: UserDefaults.standard.string(forKey: "url") ?? "https://companior.gdotgear.services/app/")!
let BIG = 64 << 20, EDGE = 8 << 20, MAX_FILES = 20000 // the same limits as app.astro
let STAMP = "^[0-9]{4}(-[0-9]{2}){5}(-backup)?$" // a backup folder's name: its UTC time, -backup when made by hand

struct Err: Error { let why: String; init(_ why: String) { self.why = why } }

// ---- files: the same rules and the same fingerprints as the web app, or the two would never agree ----
func skip(_ name: String) -> Bool { name.hasPrefix(".") || name == "node_modules" || name == "Thumbs.db" || name == "desktop.ini" }
func hex(_ d: SHA256.Digest) -> String { d.prefix(16).map { String(format: "%02x", $0) }.joined() }
func info(_ path: String) -> stat? { var s = stat(); return lstat(path, &s) == 0 ? s : nil }
func kind(_ s: stat) -> mode_t { s.st_mode & S_IFMT }
// POSIX calls on purpose: Foundation's path APIs decompose Hangul file names (NFD), which would turn a received
// "한글.txt" into a file the next compare no longer recognises. open/readdir keep a name's bytes as they are.
func handle(_ path: String, _ flags: Int32) throws -> FileHandle {
  let fd = open(path, flags | O_NOFOLLOW, 0o644)
  if fd < 0 { throw Err("read") }
  return FileHandle(fileDescriptor: fd, closeOnDealloc: true)
}
func fingerprint(_ path: String, _ size: Int) throws -> String {
  let f = try handle(path, O_RDONLY)
  var h = SHA256()
  if size > BIG { // too big to be stored: first and last 8MB + the size, as app.astro does
    h.update(data: try f.read(upToCount: EDGE) ?? Data())
    try f.seek(toOffset: UInt64(size - EDGE))
    h.update(data: try f.read(upToCount: EDGE) ?? Data())
    h.update(data: Data(String(size).utf8))
  } else { while let d = try f.read(upToCount: 1 << 20), !d.isEmpty { h.update(data: d) } }
  return hex(h.finalize())
}
// Every file the compare counts under dir, as (relative path, full path, stat). Symlinks are not followed.
func walk(_ dir: String, _ prefix: String = "", _ body: (String, String, stat) throws -> Void) throws {
  guard let d = opendir(dir) else { throw Err("read") }
  defer { closedir(d) }
  while let e = readdir(d) {
    let name = withUnsafePointer(to: &e.pointee.d_name) { String(cString: UnsafeRawPointer($0).assumingMemoryBound(to: CChar.self)) }
    let path = dir + "/" + name
    guard !skip(name), let s = info(path) else { continue } // skip() also drops "." and ".."
    if kind(s) == S_IFDIR { try walk(path, prefix + name + "/", body) }
    if kind(s) == S_IFREG { try body(prefix + name, path, s) }
  }
}
// { path: [size, mtime ms, fingerprint] } for every file under root. A file whose size and time match `cache` keeps its fingerprint.
func scan(_ root: String, _ cache: [String: [Any]]) throws -> [String: [Any]] {
  var out: [String: [Any]] = [:]
  try walk(root) { rel, path, s in
    if out.count >= MAX_FILES { throw Err("too-many") }
    let size = Int(s.st_size), at = Int(s.st_mtimespec.tv_sec) * 1000 + s.st_mtimespec.tv_nsec / 1_000_000
    if let c = cache[rel], c.count == 3, c[0] as? Int == size, c[1] as? Int == at { out[rel] = c; return }
    out[rel] = try autoreleasepool { [size, at, try fingerprint(path, size)] }
  }
  return out
}
// A path the page names is only ever a file the compare itself would list: no empty, dot or node_modules parts.
func safe(_ rel: String) -> [String]? {
  let parts = rel.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
  return parts.contains { $0.isEmpty || skip($0) || $0.contains("\0") } ? nil : parts
}
// Walk down from a folder one name at a time, never through a symlink, so a path can't leave the folder.
func descend(_ root: String, _ parts: some Sequence<String>, create: Bool) throws -> String {
  var dir = root
  for name in parts {
    dir += "/" + name
    if let s = info(dir) { if kind(s) != S_IFDIR { throw Err("read") } }
    else if !create || mkdir(dir, 0o755) != 0 { throw Err("read") }
  }
  return dir
}
// Send one file to the store -> its HTTP status. 'changed' = it is no longer the file that was fingerprinted.
// ponytail: the whole file in memory (64MB at most), so what is hashed is exactly what is sent.
func send(_ root: String, _ parts: [String], _ hash: String, _ req: URLRequest) async throws -> Int {
  let file = try descend(root, parts.dropLast(), create: false) + "/" + parts.last!
  guard let s = info(file), kind(s) == S_IFREG, s.st_size <= BIG, let f = try? handle(file, O_RDONLY) else { throw Err("changed") }
  let data = try f.readToEnd() ?? Data()
  guard hex(SHA256.hash(data: data)) == hash else { throw Err("changed") }
  var req = req
  req.httpMethod = "PUT"
  return ((try await URLSession.shared.upload(for: req, from: data)).1 as? HTTPURLResponse)?.statusCode ?? 0
}
// Bring one file of the baseline into the folder -> 'gone' (the store doesn't hold it), 'kept' (written, and the file
// it replaced was moved to .companior-replaced/<stamp>/) or 'ok'.
func fetch(_ root: String, _ parts: [String], _ hash: String, _ stamp: String, _ req: URLRequest) async throws -> String {
  let (data, res) = try await URLSession.shared.data(for: req)
  let code = (res as? HTTPURLResponse)?.statusCode
  if code == 404 { return "gone" }
  guard code == 200, hex(SHA256.hash(data: data)) == hash else { throw Err("corrupt") } // never write bytes that aren't the file the baseline names
  let name = parts.last!, file = try descend(root, parts.dropLast(), create: true) + "/" + name
  var kept = false
  if let s = info(file) {
    guard kind(s) == S_IFREG else { throw Err("write") }
    let old = try descend(root, [".companior-replaced", stamp] + parts.dropLast(), create: true) + "/" + name
    guard rename(file, old) == 0 else { throw Err("write") }
    kept = true
  }
  try handle(file, O_WRONLY | O_CREAT | O_EXCL).write(contentsOf: data)
  return kept ? "kept" : "ok"
}
// A teammate removed a file in a live-shared folder: move it to .companior-replaced/<stamp>/ -> 'kept', or 'ok' if
// it is already gone. 'changed' = it is no longer the file that was fingerprinted, so it is left alone.
func remove(_ root: String, _ parts: [String], _ hash: String, _ stamp: String) throws -> String {
  let name = parts.last!
  guard let dir = try? descend(root, parts.dropLast(), create: false), let s = info(dir + "/" + name) else { return "ok" }
  guard kind(s) == S_IFREG, (try? fingerprint(dir + "/" + name, Int(s.st_size))) == hash else { throw Err("changed") }
  let old = try descend(root, [".companior-replaced", stamp] + parts.dropLast(), create: true) + "/" + name
  guard rename(dir + "/" + name, old) == 0 else { throw Err("write") }
  return "kept"
}

// ---- backups: .companior-replaced/<stamp>/ = what receiving, live sharing or a restore replaced (<stamp> = UTC time),
// and whole-folder backups made by hand (<stamp>-backup). The folder's own compare skips it (a dot name). ----
let KEEP = ".companior-replaced"
// [{ stamp, n, bytes, files: the first 200 [path, size] }], newest first
func backups(_ root: String) -> [[String: Any]] {
  guard let keep = try? descend(root, [KEEP], create: false), let d = opendir(keep) else { return [] }
  defer { closedir(d) }
  var out: [[String: Any]] = []
  while let e = readdir(d) {
    let stamp = withUnsafePointer(to: &e.pointee.d_name) { String(cString: UnsafeRawPointer($0).assumingMemoryBound(to: CChar.self)) }
    guard stamp.range(of: STAMP, options: .regularExpression) != nil, let s = info(keep + "/" + stamp), kind(s) == S_IFDIR else { continue }
    var n = 0, bytes = 0, files: [[Any]] = []
    try? walk(keep + "/" + stamp) { rel, _, s in n += 1; bytes += Int(s.st_size); if files.count < 200 { files.append([rel, Int(s.st_size)]) } }
    out.append(["stamp": stamp, "n": n, "bytes": bytes, "files": files])
  }
  return out.sorted { ($0["stamp"] as! String) > ($1["stamp"] as! String) }
}
// Copy (an APFS clone where it can: instant and no extra space) one file, never over an existing one.
func clone(_ from: String, _ to: String) throws { if copyfile(from, to, nil, copyfile_flags_t(COPYFILE_CLONE | COPYFILE_EXCL | COPYFILE_NOFOLLOW)) != 0 { throw Err("write") } }
// The whole folder, as the compare sees it, into .companior-replaced/<stamp>/ -> how many files
func snapshot(_ root: String, _ stamp: String) throws -> Int {
  var n = 0
  try walk(root) { rel, path, _ in
    let parts = rel.split(separator: "/").map(String.init)
    try clone(path, try descend(root, [KEEP, stamp] + parts.dropLast(), create: true) + "/" + parts.last!)
    n += 1
  }
  return n
}
// Put files of backup `stamp` back (rel nil = all of them). A file in the folder that differs is first moved into
// .companior-replaced/<now>/, so a restore can be undone too -> how many files were put back.
func restore(_ root: String, _ stamp: String, _ rel: [String]?, _ now: String) throws -> Int {
  let from = try descend(root, [KEEP, stamp], create: false)
  var rels: [String] = []
  if let rel { rels = [rel.joined(separator: "/")] } else { try walk(from) { r, _, _ in rels.append(r) } }
  var n = 0
  for r in rels {
    guard let parts = safe(r) else { continue }
    let src = try descend(from, parts.dropLast(), create: false) + "/" + parts.last!
    guard let s = info(src), kind(s) == S_IFREG else { throw Err("read") }
    let dst = try descend(root, parts.dropLast(), create: true) + "/" + parts.last!
    if let c = info(dst) {
      guard kind(c) == S_IFREG else { throw Err("write") }
      if c.st_size == s.st_size, (try? fingerprint(dst, Int(c.st_size))) == (try? fingerprint(src, Int(s.st_size))) { continue } // already the same
      guard rename(dst, try descend(root, [KEEP, now] + parts.dropLast(), create: true) + "/" + parts.last!) == 0 else { throw Err("write") }
    }
    try clone(src, dst)
    n += 1
  }
  return n
}
// Delete backup `stamp` for good. Never through a symlink: descend() refuses one, and removeItem removes links, not targets.
func forget(_ root: String, _ stamp: String) throws {
  let dir = try descend(root, [KEEP, stamp], create: false)
  try FileManager.default.removeItem(atPath: dir)
}

// ---- updates: the page asks for one when mac-version.json (written by build.sh) is newer than this build ----
let appVersion = Int(Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "") ?? 0
func shell(_ tool: String, _ args: [String]) throws {
  let p = Process()
  p.executableURL = URL(fileURLWithPath: tool)
  p.arguments = args
  try p.run()
  p.waitUntilExit()
  if p.terminationStatus != 0 { throw Err("update") }
}
let appName = "Companior \(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "") (빌드 \(appVersion))"
// the build the site has now (mac-version.json beside the page), nil when it can't be reached
func latest() async -> Int? {
  let req = URLRequest(url: URL(string: "../mac-version.json", relativeTo: base)!, cachePolicy: .reloadIgnoringLocalCacheData)
  guard let (d, _) = try? await URLSession.shared.data(for: req), let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { return nil }
  return j["v"] as? Int
}
// Put the newest build (Companior-mac.zip beside the page) in place of this app and start it again, hidden if asked.
// ponytail: trusts HTTPS to the app's own site, as the page itself does; an ad hoc build has no signer to pin. With a
// Developer ID build, check the new bundle's signer here too (SecStaticCodeCheckValidity with a requirement).
// macOS may ask again for folder access afterwards: an ad hoc signature changes with every build.
func update(hidden: Bool) async throws {
  let (zip, res) = try await URLSession.shared.download(from: URL(string: "../Companior-mac.zip", relativeTo: base)!)
  guard (res as? HTTPURLResponse)?.statusCode == 200 else { throw Err("update") }
  let fm = FileManager.default, me = Bundle.main.bundleURL
  let tmp = try fm.url(for: .itemReplacementDirectory, in: .userDomainMask, appropriateFor: me, create: true) // same volume: the swap is a rename
  try shell("/usr/bin/ditto", ["-x", "-k", zip.path, tmp.path])
  let new = tmp.appendingPathComponent("Companior.app")
  guard let b = Bundle(url: new), b.bundleIdentifier == Bundle.main.bundleIdentifier,
        Int(b.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "") ?? 0 > appVersion else { throw Err("same") }
  try shell("/usr/bin/codesign", ["--verify", "--deep", "--strict", new.path]) // whole and unaltered
  _ = try fm.replaceItemAt(me, withItemAt: new)
  try? fm.removeItem(at: tmp)
  // the new build starts once this one has quit, with the same arguments (-url when testing)
  let args = CommandLine.arguments.dropFirst().filter { $0 != "--hidden" } + (hidden ? ["--hidden"] : [])
  let p = Process()
  p.executableURL = URL(fileURLWithPath: "/bin/sh")
  p.arguments = ["-c", "sleep 1; exec /usr/bin/open -n \"$0\" --args \"$@\"", me.path] + args
  try p.run()
  await MainActor.run { NSApp.terminate(nil) }
}

func check() { // mac/build.sh runs this: Companior --check
  let t = NSTemporaryDirectory() + "companior-check-\(getpid())", fm = FileManager.default
  for d in ["/sub/.hidden", "/node_modules"] { try! fm.createDirectory(atPath: t + d, withIntermediateDirectories: true) }
  for (p, s) in ["a.txt": "abc", "sub/b.txt": "", ".env": "x", "node_modules/m.js": "x", "sub/.hidden/h": "x"] { try! Data(s.utf8).write(to: URL(fileURLWithPath: t + "/" + p)) }
  symlink("/etc", t + "/out")
  let got = try! scan(t, [:])
  precondition(got.keys.sorted() == ["a.txt", "sub/b.txt"], "scan lists dot names, node_modules or symlinks")
  precondition(got["a.txt"]![2] as? String == "ba7816bf8f01cfea414140de5dae2223", "fingerprint is not sha256[:32]")
  precondition(safe("a/../b") == nil && safe("/a") == nil && safe("a/.git/x") == nil && safe("") == nil && safe("a/b.txt")! == ["a", "b.txt"], "safe()")
  precondition((try? descend(t, ["out", "x"], create: true)) == nil, "descend followed a symlink out of the folder")
  precondition((try? remove(t, ["a.txt"], "00", "s")) == nil, "remove() moved a file that is not the one named")
  precondition(try! remove(t, ["a.txt"], "ba7816bf8f01cfea414140de5dae2223", "s") == "kept" && info(t + "/a.txt") == nil && info(t + "/.companior-replaced/s/a.txt") != nil, "remove()")
  precondition(try! remove(t, ["no", "x"], "00", "s") == "ok", "remove() of a missing file")
  try! fm.removeItem(atPath: t + "/.companior-replaced")
  try! Data("abc".utf8).write(to: URL(fileURLWithPath: t + "/a.txt"))
  let b = "2026-01-01-00-00-00-backup", now = "2026-01-02-00-00-00"
  precondition(try! snapshot(t, b) == 2 && backups(t).first?["n"] as? Int == 2, "snapshot()")
  try! Data("changed".utf8).write(to: URL(fileURLWithPath: t + "/a.txt"))
  precondition(try! restore(t, b, nil, now) == 1, "restore() put back more than the changed file")
  precondition(String(data: fm.contents(atPath: t + "/a.txt")!, encoding: .utf8) == "abc" && fm.fileExists(atPath: t + "/.companior-replaced/" + now + "/a.txt"), "restore() content / undo copy")
  precondition(backups(t).map { $0["stamp"] as! String } == [b, now].sorted(by: >), "backups() order")
  try! forget(t, b)
  precondition(backups(t).count == 1, "forget()")
  try! fm.removeItem(atPath: t)
  print("ok")
}

@main final class App: NSObject, NSApplicationDelegate, NSMenuItemValidation, WKNavigationDelegate, WKScriptMessageHandlerWithReply {
  static var shared: App!
  static func main() {
    if CommandLine.arguments.contains("--check") { return check() }
    let app = NSApplication.shared
    shared = App()
    app.delegate = shared
    app.run()
  }

  var window: NSWindow!, web: WKWebView!
  let status = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
  // Folders the user picked in this app, ever: the only places the page can name, and all of them are watched.
  var roots: [String] { get { UserDefaults.standard.stringArray(forKey: "roots") ?? [] } set { UserDefaults.standard.set(newValue, forKey: "roots") } }
  var watched: Set<String> = []

  func applicationDidFinishLaunching(_ n: Notification) {
    let atLogin = NSAppleEventManager.shared().currentAppleEvent?.paramDescriptor(forKeyword: AEKeyword(keyAEPropData))?.enumCodeValue == OSType(keyAELaunchedAsLogInItem)
    let cfg = WKWebViewConfiguration()
    cfg.preferences.inactiveSchedulingPolicy = .none // keep comparing while the window is closed
    cfg.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "companior")
    web = WKWebView(frame: .zero, configuration: cfg)
    web.navigationDelegate = self
    web.load(URLRequest(url: base))
    window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1120, height: 760), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    window.title = "Companior"
    window.contentView = web
    window.isReleasedWhenClosed = false // closing the window leaves the page, and the comparing, running
    window.minSize = NSSize(width: 420, height: 480)
    window.center()
    window.setFrameAutosaveName("main")
    menus()
    roots.forEach(watch)
    if !atLogin && !CommandLine.arguments.contains("--hidden") { open() } // at login (and after an update in the background) it starts in the menu bar only
  }
  func applicationShouldHandleReopen(_ s: NSApplication, hasVisibleWindows: Bool) -> Bool { open(); return true }
  @objc func open() { NSApp.activate(ignoringOtherApps: true); window.makeKeyAndOrderFront(nil) }
  @objc func reload() { web.load(URLRequest(url: base)) }
  @objc func login() { let s = SMAppService.mainApp; try? (s.status == .enabled ? s.unregister() : s.register()) }
  // Companior > 업데이트 확인…: asks the site for its build and, when it is newer, updates in place and opens again
  @objc func checkUpdate() {
    Task { @MainActor in
      open()
      let want = await latest(), a = NSAlert()
      if let want, want > appVersion {
        a.messageText = "새 버전이 있어요"
        a.informativeText = "지금 \(appName) → 빌드 \(want). 업데이트하면 Companior가 잠깐 닫혔다가 다시 열려요. 폴더와 설정은 그대로예요."
        a.addButton(withTitle: "지금 업데이트")
        a.addButton(withTitle: "나중에")
        guard await a.beginSheetModal(for: window) == .alertFirstButtonReturn else { return }
        do { try await update(hidden: false) } catch {
          let e = NSAlert()
          e.messageText = "업데이트하지 못했어요"
          e.informativeText = "인터넷 연결을 확인하고 다시 시도해 주세요. 앱이 응용 프로그램 폴더에 없거나 그 폴더에 쓸 수 없을 때도 이렇게 돼요."
          _ = await e.beginSheetModal(for: window)
        }
      } else {
        a.messageText = want == nil ? "업데이트를 확인하지 못했어요" : "최신 버전이에요"
        a.informativeText = want == nil ? "서버에 닿지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요." : appName
        _ = await a.beginSheetModal(for: window)
      }
    }
  }
  func validateMenuItem(_ i: NSMenuItem) -> Bool { // the tick on 'open at login', wherever that item is shown
    if i.action == #selector(login) { i.state = SMAppService.mainApp.status == .enabled ? .on : .off }
    return true
  }

  func menus() {
    func item(_ title: String, _ action: Selector, _ key: String = "", shift: Bool = false, mine: Bool = false) -> NSMenuItem {
      let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
      if shift { i.keyEquivalentModifierMask = [.command, .shift] }
      if mine { i.target = self }
      return i
    }
    func menu(_ title: String, _ items: [NSMenuItem]) -> NSMenuItem { let m = NSMenu(title: title); items.forEach(m.addItem); let i = NSMenuItem(); i.submenu = m; return i }
    let main = NSMenu() // without an Edit menu, ⌘C and ⌘V do nothing in a web view
    let auto = { item("로그인할 때 자동으로 열기", #selector(self.login), mine: true) }
    let check = { item("업데이트 확인…", #selector(self.checkUpdate), mine: true) }
    let about = { NSMenuItem(title: appName, action: nil, keyEquivalent: "") } // no action: shown greyed, just to read
    main.addItem(menu("Companior", [about(), check(), .separator(), auto(), .separator(), item("Companior 가리기", #selector(NSApplication.hide(_:)), "h"), .separator(), item("Companior 종료", #selector(NSApplication.terminate(_:)), "q")]))
    main.addItem(menu("편집", [item("실행 취소", Selector(("undo:")), "z"), item("실행 복귀", Selector(("redo:")), "z", shift: true), .separator(),
      item("오려두기", #selector(NSText.cut(_:)), "x"), item("복사하기", #selector(NSText.copy(_:)), "c"), item("붙여넣기", #selector(NSText.paste(_:)), "v"), item("전체 선택", #selector(NSText.selectAll(_:)), "a")]))
    main.addItem(menu("윈도우", [item("새로 고침", #selector(reload), "r", mine: true), item("닫기", #selector(NSWindow.performClose(_:)), "w"), item("최소화", #selector(NSWindow.performMiniaturize(_:)), "m")]))
    NSApp.mainMenu = main

    status.menu = menu("", [item("Companior 열기", #selector(open), mine: true), auto(), .separator(), about(), check(), .separator(), item("Companior 종료", #selector(NSApplication.terminate(_:)))]).submenu
    let mark = Bundle.main.url(forResource: "mark", withExtension: "svg").flatMap { NSImage(contentsOf: $0) }
    mark?.isTemplate = true
    mark?.size = NSSize(width: 18, height: 18)
    status.button?.image = mark
    status.button?.imagePosition = .imageLeading
    if mark == nil { status.button?.title = "Companior" }
  }

  // ---- the page: only the app's own pages load in the window, everything else opens in the browser ----
  func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction) async -> WKNavigationActionPolicy {
    guard let u = a.request.url else { return .cancel }
    if u.scheme == "about" || a.targetFrame?.isMainFrame == false || (u.host == base.host && u.path.hasPrefix(base.path)) && a.targetFrame != nil { return .allow }
    NSWorkspace.shared.open(u)
    return .cancel
  }
  func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { // offline, e.g. right after login
    w.loadHTMLString("<meta charset=utf-8><meta name=color-scheme content='light dark'><body style='font:15px -apple-system;opacity:.6;display:grid;place-items:center;height:100vh;margin:0'>서버에 닿지 못했어요. 연결되면 자동으로 다시 열어요.", baseURL: nil)
    DispatchQueue.main.asyncAfter(deadline: .now() + 5) { self.reload() }
  }
  func webViewWebContentProcessDidTerminate(_ w: WKWebView) { reload() }

  func watch(_ root: String) {
    guard watched.insert(root).inserted else { return }
    // ponytail: a folder stays watched (and its name retained) until the app quits, even after it is unlinked
    var ctx = FSEventStreamContext(version: 0, info: Unmanaged.passRetained(root as NSString).toOpaque(), retain: nil, release: nil, copyDescription: nil)
    guard let s = FSEventStreamCreate(nil, { _, info, _, _, _, _ in
      let root = Unmanaged<NSString>.fromOpaque(info!).takeUnretainedValue() as String
      DispatchQueue.main.async { App.shared.web.callAsyncJavaScript("dispatchEvent(new CustomEvent('companior-fs', { detail: root }))", arguments: ["root": root], in: nil, in: .page, completionHandler: nil) }
    }, &ctx, [root] as CFArray, FSEventStreamEventId(kFSEventStreamEventIdSinceNow), 0.5, 0) else { return }
    FSEventStreamSetDispatchQueue(s, .main)
    FSEventStreamStart(s)
  }

  func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) async -> (Any?, String?) {
    guard m.frameInfo.isMainFrame, m.frameInfo.securityOrigin.host == base.host, let a = m.body as? [String: Any], let op = a["op"] as? String else { return (nil, "bad") }
    do { return (try await run(op, a), nil) } catch { return (nil, (error as? Err)?.why ?? "failed") }
  }
  func run(_ op: String, _ a: [String: Any]) async throws -> Any? {
    if op == "pick" {
      let p = NSOpenPanel()
      p.canChooseDirectories = true
      p.canChooseFiles = false
      p.canCreateDirectories = true
      p.prompt = "이 폴더 비교"
      open()
      guard await p.beginSheetModal(for: window) == .OK, let path = p.url?.path else { throw Err("cancel") }
      if !roots.contains(path) { roots.append(path) }
      watch(path)
      return ["mac": path, "name": (path as NSString).lastPathComponent]
    }
    if op == "version" { return appVersion }
    if op == "update" { try await update(hidden: a["hidden"] as? Bool ?? false); return nil }
    if op == "badge" { // how many files differ, on the menu bar and the Dock icon
      let n = a["n"] as? Int ?? 0
      status.button?.title = n > 0 ? "\(n)" : ""
      NSApp.dockTile.badgeLabel = n > 0 ? "\(n)" : nil
      return nil
    }
    guard let root = a["root"] as? String, roots.contains(root) else { throw Err("read") }
    if op == "scan" {
      let cache = a["cache"] as? [String: [Any]] ?? [:]
      return try await Task.detached { try scan(root, cache) }.value
    }
    if op == "backups" { return await Task.detached { backups(root) }.value }
    if op.hasPrefix("backup-") {
      guard let stamp = a["stamp"] as? String, stamp.range(of: STAMP, options: .regularExpression) != nil else { throw Err("bad") }
      if op == "backup-make" { return try await Task.detached { try snapshot(root, stamp) }.value }
      if op == "backup-forget" { try forget(root, stamp); return nil }
      guard op == "backup-restore", let now = a["now"] as? String, now.range(of: STAMP, options: .regularExpression) != nil else { throw Err("bad") }
      let rel = (a["rel"] as? String).flatMap(safe)
      if a["rel"] != nil && rel == nil { throw Err("bad") }
      return try await Task.detached { try restore(root, stamp, rel, now) }.value
    }
    guard let parts = (a["rel"] as? String).flatMap(safe), let hash = a["hash"] as? String, hash.range(of: "^[0-9a-f]{32}$", options: .regularExpression) != nil,
          let key = a["key"] as? String else { throw Err("bad") }
    var req = URLRequest(url: URL(string: "/api/files/" + hash, relativeTo: base)!)
    req.setValue(key, forHTTPHeaderField: "x-board-key")
    if op == "put" { return try await send(root, parts, hash, req) }
    guard let stamp = a["stamp"] as? String, stamp.range(of: STAMP, options: .regularExpression) != nil else { throw Err("bad") }
    if op == "get" { return try await fetch(root, parts, hash, stamp, req) }
    if op == "del" { return try remove(root, parts, hash, stamp) }
    throw Err("bad")
  }
}
