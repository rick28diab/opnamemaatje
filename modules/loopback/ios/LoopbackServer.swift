import Darwin
import Foundation

/// Kleine HTTP-server op localhost (IPv4 en IPv6) die de query van /callback?... bewaart en een bedankpagina toont.
/// Gewone sockets, zodat sluiten en opnieuw openen op dezelfde poort direct en voorspelbaar werkt.
final class LoopbackServer: @unchecked Sendable {
  struct Failure: LocalizedError {
    let step: String
    let code: Int32
    var errorDescription: String? { "Lokale poort: \(step) mislukt (\(String(cString: strerror(code))))" }
  }

  private let lock = NSLock()
  private var sources: [DispatchSourceRead] = []
  private var target = ""
  private var port: UInt16 = 0
  private var callback: String?

  /// Opent een vrije poort en geeft het nummer terug.
  func start(target: String) throws -> UInt16 {
    lock.lock()
    defer { lock.unlock() }
    closeAll()
    self.target = target
    port = 0
    callback = nil
    try openAll()
    return port
  }

  /// iOS sluit sockets als de app op de achtergrond wordt gepauzeerd; open dezelfde poort dan opnieuw.
  func resume() throws {
    lock.lock()
    defer { lock.unlock() }
    guard port != 0 else { return }
    closeAll()
    try openAll()
  }

  /// De ontvangen query, of nil zolang er niets is.
  func received() -> String? {
    lock.lock()
    defer { lock.unlock() }
    return callback
  }

  private func store(_ query: String) {
    lock.lock()
    defer { lock.unlock() }
    if port != 0 { callback = query }
  }

  func stop() {
    lock.lock()
    defer { lock.unlock() }
    port = 0
    closeAll()
  }

  private func openAll() throws {
    let v4 = try openV4(port)
    port = v4.port
    accept(on: v4.fd)
    // Safari kan localhost eerst via IPv6 proberen. IPv4 alleen is ook genoeg, dus een fout is hier geen probleem.
    if let v6 = openV6(port) { accept(on: v6) }
  }

  private func closeAll() {
    sources.forEach { $0.cancel() }
    sources = []
  }

  private func openV4(_ wanted: UInt16) throws -> (fd: Int32, port: UInt16) {
    let fd = socket(AF_INET, SOCK_STREAM, 0)
    guard fd >= 0 else { throw Failure(step: "openen", code: errno) }
    allowReuse(fd)
    var address = sockaddr_in()
    address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    address.sin_family = sa_family_t(AF_INET)
    address.sin_port = wanted.bigEndian
    address.sin_addr.s_addr = inet_addr("127.0.0.1")
    var length = socklen_t(MemoryLayout<sockaddr_in>.size)
    let status = withUnsafeMutablePointer(to: &address) { pointer in
      pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { raw -> Int32 in
        guard bind(fd, raw, length) == 0, listen(fd, 8) == 0 else { return errno }
        return getsockname(fd, raw, &length) == 0 ? 0 : errno
      }
    }
    guard status == 0 else {
      close(fd)
      throw Failure(step: "luisteren", code: status)
    }
    return (fd, UInt16(bigEndian: address.sin_port))
  }

  private func openV6(_ port: UInt16) -> Int32? {
    let fd = socket(AF_INET6, SOCK_STREAM, 0)
    guard fd >= 0 else { return nil }
    allowReuse(fd)
    var only: Int32 = 1
    setsockopt(fd, IPPROTO_IPV6, IPV6_V6ONLY, &only, socklen_t(MemoryLayout<Int32>.size))
    var address = sockaddr_in6()
    address.sin6_len = UInt8(MemoryLayout<sockaddr_in6>.size)
    address.sin6_family = sa_family_t(AF_INET6)
    address.sin6_port = port.bigEndian
    address.sin6_addr = in6addr_loopback
    let ok = withUnsafePointer(to: &address) { pointer in
      pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in6>.size)) == 0 && listen(fd, 8) == 0
      }
    }
    if ok { return fd }
    close(fd)
    return nil
  }

  private func allowReuse(_ fd: Int32) {
    var yes: Int32 = 1
    setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))
    setsockopt(fd, SOL_SOCKET, SO_REUSEPORT, &yes, socklen_t(MemoryLayout<Int32>.size))
  }

  private func accept(on fd: Int32) {
    let target = self.target
    let source = DispatchSource.makeReadSource(fileDescriptor: fd, queue: .global(qos: .userInitiated))
    source.setEventHandler { [weak self] in
      let client = Darwin.accept(fd, nil, nil)
      guard client >= 0 else { return }
      DispatchQueue.global(qos: .userInitiated).async {
        Self.serve(client, target: target) { self?.store($0) }
      }
    }
    source.setCancelHandler { close(fd) }
    sources.append(source)
    source.resume()
  }

  private static func serve(_ client: Int32, target: String, onCallback: (String) -> Void) {
    defer { close(client) }
    var yes: Int32 = 1
    setsockopt(client, SOL_SOCKET, SO_NOSIGPIPE, &yes, socklen_t(MemoryLayout<Int32>.size))
    var timeout = timeval(tv_sec: 5, tv_usec: 0)
    setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))

    var request = [UInt8]()
    var chunk = [UInt8](repeating: 0, count: 8192)
    let end = Data("\r\n\r\n".utf8)
    while Data(request).range(of: end) == nil {
      let count = recv(client, &chunk, chunk.count, 0)
      guard count > 0, request.count < 65_536 else { return }
      request.append(contentsOf: chunk[0..<count])
      // Probeert de browser https? Meteen sluiten, dan valt hij terug op http.
      if request[0] == 0x16 { return }
    }

    let query = callbackQuery(in: String(decoding: request, as: UTF8.self))
    if let query { onCallback(query) }
    var response = Array(reply(found: query != nil, target: target).utf8)[...]
    while !response.isEmpty {
      let sent = response.withUnsafeBytes { send(client, $0.baseAddress, $0.count, 0) }
      guard sent > 0 else { return }
      response = response.dropFirst(sent)
    }
    shutdown(client, SHUT_WR)
    // Wacht tot de browser alles heeft gelezen.
    _ = recv(client, &chunk, chunk.count, 0)
  }

  static func callbackQuery(in request: String) -> String? {
    let parts = (request.components(separatedBy: "\r\n").first ?? "").split(separator: " ")
    let prefix = "/callback?"
    guard parts.count == 3, parts[0] == "GET", parts[1].hasPrefix(prefix) else { return nil }
    return String(parts[1].dropFirst(prefix.count))
  }

  static func reply(found: Bool, target: String) -> String {
    guard found else { return "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n" }
    let page = """
    <!doctype html><html lang="nl"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
    <title>OpnameMaatje</title>
    <body style="font:18px -apple-system,sans-serif;margin:0;padding:64px 24px;color:#18211d;background:#f4f5f2">
    <h1 style="font-size:26px">Bijna klaar</h1><p>Ga terug naar OpnameMaatje om het koppelen af te ronden.</p>
    <a href="\(target)" style="display:block;text-align:center;padding:16px;border-radius:12px;background:#0b6b4f;color:#fff;text-decoration:none">Terug naar OpnameMaatje</a>
    """
    return "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: \(page.utf8.count)\r\nConnection: close\r\n\r\n\(page)"
  }
}
