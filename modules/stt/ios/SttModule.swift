import ExpoModulesCore

// The JS face of SttEngine: the same calls and "onText" events as the
// Android module, so src/lib/localStt.ts runs unchanged on both.
public final class SttModule: Module {
  private lazy var engine = SttEngine { [weak self] body in self?.sendEvent("onText", body) }

  public func definition() -> ModuleDefinition {
    Name("ReherzaStt")
    Events("onText")

    OnDestroy {
      self.engine.release {}
    }

    AsyncFunction("unzip") { (zipPath: String, dest: String, promise: Promise) in
      self.engine.unzip(zipPath, dest) { settle(promise, "ERR_STT_UNZIP", $0) }
    }

    AsyncFunction("loadVosk") { (path: String, promise: Promise) in
      self.engine.loadVosk(path) { settle(promise, "ERR_STT_VOSK", $0) }
    }

    AsyncFunction("loadWhisper") { (encoder: String, decoder: String, tokens: String, language: String, promise: Promise) in
      self.engine.loadWhisper(encoder, decoder, tokens, language) { settle(promise, "ERR_STT_WHISPER", $0) }
    }

    AsyncFunction("loadVad") { (path: String, promise: Promise) in
      self.engine.loadVad(path) { settle(promise, "ERR_STT_VAD", $0) }
    }

    Function("begin") { (lineId: Int, engineName: String, grammar: String?) in
      self.engine.begin(lineId, engineName, grammar)
    }

    Function("feed") { (samples: Float32Array) -> Float in
      let n = samples.length
      return self.engine.feed(samples.rawPointer.assumingMemoryBound(to: Float.self), n)
    }

    Function("end") {
      self.engine.end()
    }

    AsyncFunction("release") { (promise: Promise) in
      self.engine.release { promise.resolve(nil) }
    }
  }
}

private func settle(_ promise: Promise, _ code: String, _ error: Error?) {
  if let error {
    promise.reject(code, error.localizedDescription)
  } else {
    promise.resolve(nil)
  }
}
