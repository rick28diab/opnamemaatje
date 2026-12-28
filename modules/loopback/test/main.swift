// Draait op de Mac in GitHub Actions: test de echte server met curl.
import Foundation

func curl(_ url: String) -> String {
  let process = Process()
  process.executableURL = URL(fileURLWithPath: "/usr/bin/curl")
  process.arguments = ["-sS", "-m", "5", "-o", "/dev/null", "-w", "%{http_code}", url]
  let pipe = Pipe()
  process.standardOutput = pipe
  try! process.run()
  process.waitUntilExit()
  return String(decoding: pipe.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
}
func check(_ name: String, _ got: String, _ want: String) {
  print(got.lowercased() == want.lowercased() ? "ok  " : "FOUT", name, "->", got)
  if got.lowercased() != want.lowercased() { exit(1) }
}

let server = LoopbackServer()
let first = try server.start(target: "nl.readvanes.opnamemaatje:/oauth")
check("nog niets", server.received() ?? "nil", "nil")
let port = first
let want = "200"
let query = "code=a%2Bb&state=q"
for host in ["localhost", "127.0.0.1", "[::1]"] {
  check(host, curl("http://\(host):\(port)/callback?code=a%2Bb&state=q"), want)
}
check("query bewaard", server.received() ?? "nil", query)
check("ander pad", curl("http://localhost:\(port)/favicon.ico"), "404")
_ = try server.start(target: "x:/y")
check("nieuwe poging is leeg", server.received() ?? "nil", "nil")
let port2 = try server.start(target: "nl.readvanes.opnamemaatje:/oauth")
for ronde in 1...5 {
  try server.resume()
  check("na heropenen \(ronde)", curl("http://localhost:\(port2)/callback?code=a%2Bb&state=q"), want)
}
_ = curl("https://localhost:\(port2)/callback?x=1")
check("na https-poging", curl("http://localhost:\(port2)/callback?code=a%2Bb&state=q"), want)
check("query bewaard na heropenen", server.received() ?? "nil", query)
server.stop()
usleep(200_000)
check("na stoppen", curl("http://localhost:\(port2)/callback?code=1"), "000")
