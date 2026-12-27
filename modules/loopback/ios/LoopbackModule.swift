import ExpoModulesCore

/// Vangt tijdens het inloggen de OAuth-terugkeer op localhost op. Alleen bereikbaar vanaf dit toestel.
public final class LoopbackModule: Module {
  private let server = LoopbackServer()

  public func definition() -> ModuleDefinition {
    Name("Loopback")

    AsyncFunction("start") { (target: String) -> Int in
      Int(try self.server.start(target: target))
    }

    AsyncFunction("stop") {
      self.server.stop()
    }

    OnAppEntersForeground {
      try? self.server.resume()
    }

    OnDestroy {
      self.server.stop()
    }
  }
}
