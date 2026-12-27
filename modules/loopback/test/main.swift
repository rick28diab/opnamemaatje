// Draait op de Mac in GitHub Actions: test de echte server met curl.
import Foundation

func curl(_ url: String) -> String {
  let process = Process()
  process.executableURL = URL(fileURLWithPath: "/usr/bin/curl")
  process.arguments = ["-sS", "-m", "5", "-o", "/dev/null", "-w", "%{http_code} %header{location}", url]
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
let port = try server.start(target: "nl.readvanes.opnamemaatje:/oauth")
let want = "302 nl.readvanes.opnamemaatje:/oauth?code=a%2Bb&state=q"
for host in ["localhost", "127.0.0.1", "[::1]"] {
  check(host, curl("http://\(host):\(port)/callback?code=a%2Bb&state=q"), want)
}
check("ander pad", curl("http://localhost:\(port)/favicon.ico"), "404 ")
for ronde in 1...5 {
  try server.resume()
  check("na heropenen \(ronde)", curl("http://localhost:\(port)/callback?code=a%2Bb&state=q"), want)
}
_ = curl("https://localhost:\(port)/callback?x=1")
check("na https-poging", curl("http://localhost:\(port)/callback?code=a%2Bb&state=q"), want)
server.stop()
usleep(200_000)
check("na stoppen", curl("http://localhost:\(port)/callback?code=1"), "000 ")
