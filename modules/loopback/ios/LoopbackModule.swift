import ExpoModulesCore
import UIKit

/// Vangt tijdens het inloggen in Safari de OAuth-terugkeer op localhost op. Alleen bereikbaar vanaf dit toestel.
public final class LoopbackModule: Module {
  private let server = LoopbackServer()
  // Alleen op de main thread gebruikt.
  private var active = false
  private var task = UIBackgroundTaskIdentifier.invalid

  public func definition() -> ModuleDefinition {
    Name("Loopback")

    AsyncFunction("start") { (target: String) -> Int in
      let port = Int(try self.server.start(target: target))
      self.active = true
      self.keepAlive()
      return port
    }.runOnQueue(.main)

    AsyncFunction("received") { () -> String? in
      self.server.received()
    }

    AsyncFunction("stop") {
      self.server.stop()
      self.active = false
      self.endTask()
    }.runOnQueue(.main)

    OnAppEntersForeground {
      DispatchQueue.main.async {
        guard self.active else { return }
        try? self.server.resume()
        self.keepAlive()
      }
    }

    OnDestroy {
      self.server.stop()
    }
  }

  /// Vraagt iOS om de app nog even wakker te houden (ongeveer 30 seconden) terwijl Safari open is.
  private func keepAlive() {
    endTask()
    task = UIApplication.shared.beginBackgroundTask(withName: "Inloggen bij Boya") { [weak self] in
      self?.endTask()
    }
  }

  private func endTask() {
    guard task != .invalid else { return }
    UIApplication.shared.endBackgroundTask(task)
    task = .invalid
  }
}
