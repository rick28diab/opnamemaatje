import ExpoModulesCore
import Foundation
import Network

/// Luistert tijdens het inloggen op 127.0.0.1 en stuurt de OAuth-terugkeer door naar het adres van de app.
/// Alleen bereikbaar vanaf dit toestel.
public final class LoopbackModule: Module {
  private let server = LoopbackServer()

  public func definition() -> ModuleDefinition {
    Name("Loopback")

    AsyncFunction("start") { (target: String, promise: Promise) in
      self.server.start(target: target) { result in
        switch result {
        case .success(let port): promise.resolve(Int(port))
        case .failure(let error): promise.reject("ERR_LOOPBACK", error.localizedDescription)
        }
      }
    }

    AsyncFunction("stop") {
      self.server.stop()
    }

    // iOS sluit de poort als je tijdens het inloggen even naar Mail gaat voor een code.
    OnAppEntersForeground {
      self.server.resume()
    }

    OnDestroy {
      self.server.stop()
    }
  }
}

private final class LoopbackServer: @unchecked Sendable {
  private let queue = DispatchQueue(label: "nl.readvanes.loopback")
  // Alles hieronder wordt alleen op `queue` gebruikt.
  private var listener: NWListener?
  private var target = ""
  private var port: NWEndpoint.Port?
  private var pending: ((Result<UInt16, Error>) -> Void)?

  func start(target: String, completion: @escaping @Sendable (Result<UInt16, Error>) -> Void) {
    queue.async {
      self.target = target
      self.port = nil
      self.pending = completion
      self.listen(on: .any)
    }
  }

  func resume() {
    queue.async {
      if let port = self.port { self.listen(on: port) }
    }
  }

  func stop() {
    queue.async {
      self.port = nil
      self.listener?.cancel()
      self.listener = nil
    }
  }

  private func finish(_ result: Result<UInt16, Error>) {
    pending?(result)
    pending = nil
  }

  private func listen(on port: NWEndpoint.Port) {
    listener?.cancel()
    listener = nil
    do {
      let parameters = NWParameters.tcp
      parameters.allowLocalEndpointReuse = true
      parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: port)
      let listener = try NWListener(using: parameters)
      listener.stateUpdateHandler = { [weak self, weak listener] state in
        switch state {
        case .ready:
          guard let actual = listener?.port else { return }
          self?.port = actual
          self?.finish(.success(actual.rawValue))
        case .failed(let error):
          listener?.cancel()
          self?.finish(.failure(error))
        default:
          break
        }
      }
      listener.newConnectionHandler = { [weak self] connection in
        self?.serve(connection)
      }
      self.listener = listener
      listener.start(queue: queue)
    } catch {
      finish(.failure(error))
    }
  }

  private func serve(_ connection: NWConnection) {
    connection.start(queue: queue)
    receive(connection, buffer: Data())
  }

  private func receive(_ connection: NWConnection, buffer: Data) {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 16_384) { [weak self] data, _, isComplete, error in
      guard let self else { return connection.cancel() }
      var buffer = buffer
      if let data { buffer.append(data) }
      if buffer.range(of: Data("\r\n\r\n".utf8)) != nil {
        self.respond(connection, request: String(decoding: buffer, as: UTF8.self))
      } else if isComplete || error != nil || buffer.count > 65_536 {
        connection.cancel()
      } else {
        self.receive(connection, buffer: buffer)
      }
    }
  }

  private func respond(_ connection: NWConnection, request: String) {
    let line = request.components(separatedBy: "\r\n").first ?? ""
    let parts = line.split(separator: " ")
    let prefix = "/callback?"
    let response: String
    if parts.count == 3, parts[0] == "GET", parts[1].hasPrefix(prefix) {
      let query = parts[1].dropFirst(prefix.count)
      response = "HTTP/1.1 302 Found\r\nLocation: \(target)?\(query)\r\nCache-Control: no-store\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    } else {
      response = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    }
    connection.send(content: Data(response.utf8), completion: .contentProcessed { _ in connection.cancel() })
  }
}
