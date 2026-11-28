import Foundation
import SherpaOnnxC
// Vosk's C functions come from vosk_api.h, a header of this pod.

// On-device speech for the scenes: the iOS twin of the Android module
// (android/.../SttModule.kt), with the same engines, thresholds and results,
// fed from the app's own mic frames (16 kHz mono Float32).
//  - Vosk (Kaldi), English: a recognizer per line limited to its words.
//  - Whisper tiny (sherpa-onnx / ONNX Runtime), 99 languages: transcribes
//    each stretch of speech, re-read while it grows, so words follow along.
//  - Silero VAD (sherpa-onnx): speech probability per 32 ms window, which
//    the scene uses to tell when the actor is speaking, and which cuts speech
//    into utterances for Whisper.
//
// sherpa-onnx's iOS library doesn't expose the raw probability (Android's
// Vad.compute), only a detector's speech/no-speech state. Two detectors on
// the same windows give the probability at the thresholds the app reads it
// at (VAD_ON 0.5, VAD_OFF 0.35, in lib/rehearsal and below):
//   `vad`     starts above 0.5, holds down to 0.35
//   `vadHigh` starts above 0.65, holds down to 0.5
// and feed() reports 0 (off), 1 (above 0.5), 0.4 (holding between 0.35 and
// 0.5), or 0.5 (just started; above 0.5 at the start, not yet above 0.65).
//
// Queues: `audio` runs VAD, Vosk and Whisper's buffering in frame order and
// never waits on a decode; `asr` runs Whisper decodes. Neither is the JS thread.
final class SttEngine: @unchecked Sendable {
  static let sampleRate: Int32 = 16000
  static let vadWindow = 512 // 32 ms, Silero's window at 16 kHz
  // The web VAD's thresholds: speech starts at 0.5 and holds down to 0.35.
  static let vadOn: Float = 0.5
  static let vadOff: Float = 0.35
  static let prerollWindows = 10 // ~320 ms
  static let endSilence = 16000 * 6 / 10 // 600 ms closes an utterance
  static let partialEvery = 16000 * 7 / 10 // re-read the growing utterance every 700 ms
  static let maxUtterance = 16000 * 25 // Whisper reads at most 30 s

  struct Failure: LocalizedError {
    let message: String
    var errorDescription: String? { message }
  }

  private let audio = DispatchQueue(label: "co.reherza.stt.audio", qos: .userInitiated)
  private let asr = DispatchQueue(label: "co.reherza.stt.asr", qos: .userInitiated)
  private let emit: @Sendable ([String: Any]) -> Void

  // Models (audio queue; loaded once, kept while a scene is open).
  private var voskModel: OpaquePointer?
  private var whisper: OpaquePointer?
  private var whisperLanguage: String?
  private var vad: OpaquePointer?
  private var vadHigh: OpaquePointer?
  private var highSeen = false // vadHigh was on since vad last turned on

  // The line being followed (audio queue).
  private var engine = ""
  private var line = 0
  private var segment = 0
  private var vosk: OpaquePointer?
  private var lastPartial = ""
  private let probLock = NSLock()
  private var lastProbValue: Float = -1
  private var lastProb: Float {
    get { probLock.lock(); defer { probLock.unlock() }; return lastProbValue }
    set { probLock.lock(); lastProbValue = newValue; probLock.unlock() }
  }

  // VAD windows and Whisper utterance buffering (audio queue).
  private var window = [Float](repeating: 0, count: SttEngine.vadWindow)
  private var windowFill = 0
  private var preroll: [[Float]] = []
  private var utterance = [Float](repeating: 0, count: SttEngine.maxUtterance)
  private var uttLen = 0
  private var inSpeech = false
  private var silence = 0
  private var sinceDecode = 0
  private var decoding = false

  init(emit: @escaping @Sendable ([String: Any]) -> Void) {
    self.emit = emit
    vosk_set_log_level(-1) // warnings only, as on Android
  }

  // ── Calls (any thread; work runs on `audio`) ───────────────────────────

  /// Unpack a downloaded model zip into `dest` (zip-slip safe).
  func unzip(_ zipPath: String, _ dest: String, _ done: @escaping @Sendable (Error?) -> Void) {
    audio.async {
      do { try Unzip.extract(zipPath, to: dest); done(nil) } catch { done(error) }
    }
  }

  func loadVosk(_ path: String, _ done: @escaping @Sendable (Error?) -> Void) {
    load(done) {
      if self.voskModel != nil { return }
      guard let m = vosk_model_new(path) else { throw Failure(message: "Vosk model failed to load") }
      self.voskModel = m
    }
  }

  /// language: an ISO code ("en", "fr"…), or "" to detect it from the speech.
  func loadWhisper(_ encoder: String, _ decoder: String, _ tokens: String, _ language: String, _ done: @escaping @Sendable (Error?) -> Void) {
    load(done) {
      if self.whisper != nil && self.whisperLanguage == language { return }
      self.dropWhisper()
      let rec: OpaquePointer? = cStrings([encoder, decoder, tokens, language, "transcribe", "cpu", "greedy_search"]) { p in
        var c = SherpaOnnxOfflineRecognizerConfig()
        c.feat_config.sample_rate = SttEngine.sampleRate
        c.feat_config.feature_dim = 80
        c.model_config.whisper.encoder = p[0]
        c.model_config.whisper.decoder = p[1]
        c.model_config.tokens = p[2]
        c.model_config.whisper.language = p[3]
        c.model_config.whisper.task = p[4]
        c.model_config.whisper.tail_paddings = 1000 // the Kotlin API's default
        c.model_config.provider = p[5]
        c.model_config.num_threads = 2
        c.decoding_method = p[6]
        return SherpaOnnxCreateOfflineRecognizer(&c)
      }
      guard let rec else { throw Failure(message: "Whisper failed to load") }
      self.whisper = rec
      self.whisperLanguage = language
    }
  }

  func loadVad(_ path: String, _ done: @escaping @Sendable (Error?) -> Void) {
    load(done) {
      if self.vad != nil { return }
      // Each holds to 0.15 below where it starts (the library's default).
      guard let low = makeVad(path, SttEngine.vadOn) else { throw Failure(message: "VAD failed to load") }
      guard let high = makeVad(path, SttEngine.vadOn + 0.15) else {
        SherpaOnnxDestroyVoiceActivityDetector(low)
        throw Failure(message: "VAD failed to load")
      }
      self.vad = low
      self.vadHigh = high
    }
  }

  /// A new line. engine "vosk": a recognizer limited to `grammar` (a JSON
  /// array of phrases), or unrestricted when nil or it can't be built.
  /// engine "whisper": utterances cut by the VAD.
  func begin(_ lineId: Int, _ engineName: String, _ grammar: String?) {
    audio.async {
      self.closeLine()
      self.engine = engineName
      self.line = lineId
      if engineName == "vosk", let m = self.voskModel {
        self.vosk = grammar.flatMap { vosk_recognizer_new_grm(m, Float(SttEngine.sampleRate), $0) }
          ?? vosk_recognizer_new(m, Float(SttEngine.sampleRate))
      }
    }
  }

  /// Copied now (the JS buffer is reused) and processed on the audio queue.
  /// Returns the latest speech probability (see the top), or -1 without a VAD.
  func feed(_ samples: UnsafePointer<Float>, _ count: Int) -> Float {
    if count <= 0 { return lastProb }
    let frame = Array(UnsafeBufferPointer(start: samples, count: count))
    let queued = DispatchTime.now().uptimeNanoseconds
    audio.async { self.process(frame, queued) }
    return lastProb
  }

  func end() {
    audio.async { self.closeLine() }
  }

  func release(_ done: @escaping @Sendable () -> Void) {
    audio.async { self.closeLine(); self.releaseModels(); done() }
  }

  private func load(_ done: @escaping @Sendable (Error?) -> Void, _ block: @escaping @Sendable () throws -> Void) {
    audio.async {
      do { try block(); done(nil) } catch { done(error) }
    }
  }

  // ── Audio queue ────────────────────────────────────────────────────────
  private func process(_ frame: [Float], _ queued: UInt64) {
    if engine.isEmpty { return }
    if let r = vosk { feedVosk(r, frame, queued) }
    guard let v = vad, let vh = vadHigh else { return }
    var i = 0
    while i < frame.count {
      let k = min(frame.count - i, SttEngine.vadWindow - windowFill)
      window.replaceSubrange(windowFill..<windowFill + k, with: frame[i..<i + k])
      windowFill += k
      i += k
      if windowFill == SttEngine.vadWindow {
        windowFill = 0
        let on = detect(v, window)
        let high = detect(vh, window)
        if !on { highSeen = false } else if high { highSeen = true }
        let prob: Float = !on ? 0 : high ? 1 : highSeen ? 0.4 : 0.5
        lastProb = prob
        if engine == "whisper" { whisperWindow(window, prob, queued) }
      }
    }
  }

  private func detect(_ v: OpaquePointer, _ w: [Float]) -> Bool {
    SherpaOnnxVoiceActivityDetectorAcceptWaveform(v, w, Int32(w.count))
    // Finished speech segments are kept by the detector; nothing here uses
    // them, so they are dropped as they appear.
    while SherpaOnnxVoiceActivityDetectorEmpty(v) == 0 { SherpaOnnxVoiceActivityDetectorPop(v) }
    return SherpaOnnxVoiceActivityDetectorDetected(v) != 0
  }

  private func feedVosk(_ r: OpaquePointer, _ frame: [Float], _ queued: UInt64) {
    let pcm = frame.map { s -> Int16 in Int16((s.isNaN ? 0 : min(max(s, -1), 1)) * 32767) }
    let state = pcm.withUnsafeBufferPointer { vosk_recognizer_accept_waveform_s(r, $0.baseAddress, Int32($0.count)) }
    if state < 0 {
      emit(["line": line, "error": "decode failed"])
    } else if state > 0 {
      let text = voskText(vosk_recognizer_result(r), "text")
      if !text.isEmpty { send(line, segment, text, true, queued) }
      segment += 1
      lastPartial = ""
    } else {
      let text = voskText(vosk_recognizer_partial_result(r), "partial")
      if text != lastPartial { lastPartial = text; send(line, segment, text, false, queued) }
    }
  }

  private func voskText(_ json: UnsafePointer<CChar>?, _ key: String) -> String {
    guard let json,
          let obj = try? JSONSerialization.jsonObject(with: Data(String(cString: json).utf8)) as? [String: Any]
    else { return "" }
    return obj[key] as? String ?? ""
  }

  // One 32 ms window for Whisper: speech starts an utterance (with a little
  // audio from before it, so the first syllable isn't clipped), grows it, and
  // a pause closes it. While it grows it is re-read every partialEvery, when
  // the decoder is free.
  private func whisperWindow(_ w: [Float], _ prob: Float, _ queued: UInt64) {
    let speech = prob >= (inSpeech ? SttEngine.vadOff : SttEngine.vadOn)
    if !inSpeech {
      preroll.append(w)
      if preroll.count > SttEngine.prerollWindows { preroll.removeFirst() }
      if !speech { return }
      inSpeech = true
      uttLen = 0
      silence = 0
      sinceDecode = 0
      for p in preroll { append(p) }
      preroll.removeAll()
      return
    }
    append(w)
    silence = speech ? 0 : silence + w.count
    sinceDecode += w.count
    if silence >= SttEngine.endSilence || uttLen + SttEngine.vadWindow > SttEngine.maxUtterance {
      decode(Array(utterance[0..<uttLen]), true, queued)
      segment += 1
      inSpeech = false
      uttLen = 0
    } else if sinceDecode >= SttEngine.partialEvery && !decoding {
      sinceDecode = 0
      decode(Array(utterance[0..<uttLen]), false, queued)
    }
  }

  private func append(_ w: [Float]) {
    let k = min(w.count, SttEngine.maxUtterance - uttLen)
    utterance.replaceSubrange(uttLen..<uttLen + k, with: w[0..<k])
    uttLen += k
  }

  private func decode(_ samples: [Float], _ final: Bool, _ queued: UInt64) {
    guard let rec = whisper else { return }
    let lineId = line
    let seg = segment
    if !final { decoding = true }
    asr.async {
      defer { if !final { self.audio.async { self.decoding = false } } }
      guard let stream = SherpaOnnxCreateOfflineStream(rec) else {
        self.emit(["line": lineId, "error": "decode failed"])
        return
      }
      samples.withUnsafeBufferPointer { SherpaOnnxAcceptWaveformOffline(stream, SttEngine.sampleRate, $0.baseAddress, Int32($0.count)) }
      SherpaOnnxDecodeOfflineStream(rec, stream)
      var text = ""
      if let r = SherpaOnnxGetOfflineStreamResult(stream) {
        if let t = r.pointee.text { text = String(cString: t).trimmingCharacters(in: .whitespacesAndNewlines) }
        SherpaOnnxDestroyOfflineRecognizerResult(r)
      }
      SherpaOnnxDestroyOfflineStream(stream)
      if !text.isEmpty || final { self.send(lineId, seg, text, final, queued) }
    }
  }

  private func closeLine() {
    if let r = vosk { vosk_recognizer_free(r) }
    vosk = nil
    engine = ""
    segment = 0
    lastPartial = ""
    lastProb = -1
    windowFill = 0
    preroll.removeAll()
    uttLen = 0
    inSpeech = false
    highSeen = false
    for v in [vad, vadHigh] { if let v { SherpaOnnxVoiceActivityDetectorReset(v) } }
  }

  // Freed on `asr` after any decode already queued, which still uses it.
  private func dropWhisper() {
    guard let w = whisper else { return }
    whisper = nil
    whisperLanguage = nil
    asr.async { SherpaOnnxDestroyOfflineRecognizer(w) }
  }

  private func releaseModels() {
    if let m = voskModel { vosk_model_free(m) }
    voskModel = nil
    dropWhisper()
    for v in [vad, vadHigh] { if let v { SherpaOnnxDestroyVoiceActivityDetector(v) } }
    vad = nil
    vadHigh = nil
  }

  // latencyMs: from the audio reaching native to its result (queue + decode).
  private func send(_ lineId: Int, _ seg: Int, _ text: String, _ final: Bool, _ queued: UInt64) {
    let latencyMs = Int((DispatchTime.now().uptimeNanoseconds - queued) / 1_000_000)
    emit(["line": lineId, "segment": seg, "text": text, "final": final, "latencyMs": latencyMs])
  }
}

/// A Silero detector that reports each window as it is: speech once a window
/// is above `threshold`, until one is at or below `threshold` - 0.15. Minimum
/// speech and silence are a value that rounds to zero samples (0 itself means
/// "use the default", 0.25 s / 0.5 s).
private func makeVad(_ path: String, _ threshold: Float) -> OpaquePointer? {
  cStrings([path, "cpu"]) { p in
    var c = SherpaOnnxVadModelConfig()
    c.silero_vad.model = p[0]
    c.silero_vad.threshold = threshold
    c.silero_vad.min_silence_duration = 0.00001
    c.silero_vad.min_speech_duration = 0.00001
    c.silero_vad.window_size = Int32(SttEngine.vadWindow)
    c.silero_vad.max_speech_duration = 30
    c.sample_rate = SttEngine.sampleRate
    c.num_threads = 1
    c.provider = p[1]
    return SherpaOnnxCreateVoiceActivityDetector(&c, 30)
  }
}

/// C strings for a config struct, valid only inside `body`.
private func cStrings<R>(_ strings: [String], _ body: ([UnsafePointer<CChar>]) -> R) -> R {
  let owned = strings.map { strdup($0)! }
  defer { owned.forEach { free($0) } }
  return body(owned.map { UnsafePointer($0) })
}
