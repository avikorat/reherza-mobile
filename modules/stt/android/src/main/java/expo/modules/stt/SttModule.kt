package expo.modules.stt

import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.OfflineModelConfig
import com.k2fsa.sherpa.onnx.OfflineRecognizer
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig
import com.k2fsa.sherpa.onnx.OfflineWhisperModelConfig
import com.k2fsa.sherpa.onnx.SileroVadModelConfig
import com.k2fsa.sherpa.onnx.Vad
import com.k2fsa.sherpa.onnx.VadModelConfig
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.typedarray.Float32Array
import java.io.File
import java.nio.ByteOrder
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.zip.ZipInputStream
import org.json.JSONObject
import org.vosk.LibVosk
import org.vosk.LogLevel
import org.vosk.Model
import org.vosk.Recognizer

// On-device speech for the scenes, fed from the app's own mic frames (the
// scene already captures the mic for loudness and the scoring file, so no
// second recorder is opened). Three models (docs/Speech Recognition and Cue
// Timing):
//  - Vosk (Kaldi), English: a recognizer per line limited to its words.
//  - Whisper tiny (sherpa-onnx / ONNX Runtime), 99 languages: transcribes
//    each stretch of speech, re-read while it grows, so words follow along.
//  - Silero VAD (sherpa-onnx): speech probability per 32 ms, which the scene
//    uses to tell when the actor is speaking, and which cuts speech into
//    utterances for Whisper.
//
// Threads: `audio` runs VAD, Vosk and Whisper's buffering in frame order and
// never waits on a decode; `asr` runs Whisper decodes. Neither is the JS thread.
class SttModule : Module() {
  private val audio = Executors.newSingleThreadExecutor()
  private val asr = Executors.newSingleThreadExecutor()

  // Models (loaded once, kept while a scene is open).
  private var voskModel: Model? = null
  private var whisper: OfflineRecognizer? = null
  private var whisperLanguage: String? = null
  private var vad: Vad? = null

  // The line being followed (audio thread only).
  private var engine = ""
  private var line = 0
  private var segment = 0
  private var vosk: Recognizer? = null
  private var lastPartial = ""
  @Volatile private var lastProb = -1f

  // VAD windows and Whisper utterance buffering (audio thread only).
  private val window = FloatArray(VAD_WINDOW)
  private var windowFill = 0
  private val preroll = ArrayDeque<FloatArray>()
  private var utterance = FloatArray(MAX_UTTERANCE)
  private var uttLen = 0
  private var inSpeech = false
  private var silence = 0
  private var sinceDecode = 0
  private val decoding = AtomicBoolean(false)

  override fun definition() = ModuleDefinition {
    Name("ReherzaStt")
    Events("onText")

    OnCreate { LibVosk.setLogLevel(LogLevel.WARNINGS) }
    OnDestroy {
      audio.execute { closeLine(); releaseModels() }
      audio.shutdown()
      asr.shutdown()
    }

    // Unpack a downloaded model zip into `dest` (zip-slip safe).
    AsyncFunction("unzip") { zipPath: String, dest: String, promise: Promise ->
      audio.execute {
        try {
          val root = File(dest).canonicalFile
          root.mkdirs()
          ZipInputStream(File(zipPath).inputStream().buffered()).use { zip ->
            while (true) {
              val entry = zip.nextEntry ?: break
              val out = File(root, entry.name).canonicalFile
              if (!out.path.startsWith(root.path + File.separator)) throw IllegalStateException("bad entry ${entry.name}")
              if (entry.isDirectory) out.mkdirs()
              else { out.parentFile?.mkdirs(); out.outputStream().use { zip.copyTo(it) } }
            }
          }
          promise.resolve(null)
        } catch (e: Throwable) {
          promise.reject(CodedException("ERR_STT_UNZIP", e.message ?: "unzip failed", e))
        }
      }
    }

    AsyncFunction("loadVosk") { path: String, promise: Promise ->
      load(promise, "ERR_STT_VOSK") { if (voskModel == null) voskModel = Model(path) }
    }

    // language: an ISO code ("en", "fr"…), or "" to detect it from the speech.
    AsyncFunction("loadWhisper") { encoder: String, decoder: String, tokens: String, language: String, promise: Promise ->
      load(promise, "ERR_STT_WHISPER") {
        if (whisper != null && whisperLanguage == language) return@load
        whisper?.release()
        whisper = OfflineRecognizer(
          null,
          OfflineRecognizerConfig(
            featConfig = FeatureConfig(sampleRate = SAMPLE_RATE, featureDim = 80),
            modelConfig = OfflineModelConfig(
              whisper = OfflineWhisperModelConfig(encoder = encoder, decoder = decoder, language = language),
              tokens = tokens,
              numThreads = 2,
            ),
          ),
        )
        whisperLanguage = language
      }
    }

    AsyncFunction("loadVad") { path: String, promise: Promise ->
      load(promise, "ERR_STT_VAD") {
        if (vad == null) {
          vad = Vad(
            null,
            VadModelConfig(
              sileroVadModelConfig = SileroVadModelConfig(model = path, windowSize = VAD_WINDOW),
              sampleRate = SAMPLE_RATE,
              numThreads = 1,
            ),
          )
        }
      }
    }

    // A new line. engine "vosk": a recognizer limited to `grammar` (a JSON
    // array of phrases), or unrestricted when null or it can't be built.
    // engine "whisper": utterances cut by the VAD.
    Function("begin") { lineId: Int, engineName: String, grammar: String? ->
      audio.execute {
        closeLine()
        engine = engineName
        line = lineId
        if (engine == "vosk") {
          val m = voskModel
          if (m != null) {
            vosk = try {
              if (grammar != null) Recognizer(m, SAMPLE_RATE.toFloat(), grammar) else Recognizer(m, SAMPLE_RATE.toFloat())
            } catch (e: Throwable) {
              try { Recognizer(m, SAMPLE_RATE.toFloat()) } catch (e2: Throwable) { null }
            }
          }
        }
      }
    }

    // 16 kHz mono Float32 frames. Copied now (the JS buffer is reused) and
    // processed on the audio thread. Returns the latest speech probability
    // (0…1), or -1 without a VAD.
    Function("feed") { samples: Float32Array ->
      val n = samples.length
      val src = samples.toDirectBuffer().order(ByteOrder.nativeOrder()).asFloatBuffer()
      val frame = FloatArray(n)
      src.get(frame, 0, n)
      val queued = System.nanoTime()
      audio.execute { process(frame, queued) }
      lastProb
    }

    Function("end") {
      audio.execute { closeLine() }
    }

    AsyncFunction("release") { promise: Promise ->
      audio.execute { closeLine(); releaseModels(); promise.resolve(null) }
    }
  }

  private fun load(promise: Promise, code: String, block: () -> Unit) {
    audio.execute {
      try { block(); promise.resolve(null) } catch (e: Throwable) { promise.reject(CodedException(code, e.message ?: "load failed", e)) }
    }
  }

  // ── Audio thread ───────────────────────────────────────────────────────
  private fun process(frame: FloatArray, queued: Long) {
    if (engine.isEmpty()) return
    vosk?.let { feedVosk(it, frame, queued) }
    val v = vad ?: return
    var i = 0
    while (i < frame.size) {
      val k = minOf(frame.size - i, VAD_WINDOW - windowFill)
      System.arraycopy(frame, i, window, windowFill, k)
      windowFill += k
      i += k
      if (windowFill == VAD_WINDOW) {
        windowFill = 0
        val prob = try { v.compute(window.copyOf()) } catch (e: Throwable) { -1f }
        lastProb = prob
        if (engine == "whisper") whisperWindow(window.copyOf(), prob, queued)
      }
    }
  }

  private fun feedVosk(r: Recognizer, frame: FloatArray, queued: Long) {
    val pcm = ShortArray(frame.size) { (frame[it].coerceIn(-1f, 1f) * 32767f).toInt().toShort() }
    try {
      if (r.acceptWaveForm(pcm, pcm.size)) {
        val text = JSONObject(r.result).optString("text")
        if (text.isNotEmpty()) emit(line, segment, text, true, queued)
        segment += 1
        lastPartial = ""
      } else {
        val text = JSONObject(r.partialResult).optString("partial")
        if (text != lastPartial) { lastPartial = text; emit(line, segment, text, false, queued) }
      }
    } catch (e: Throwable) {
      sendEvent("onText", mapOf("line" to line, "error" to (e.message ?: "decode failed")))
    }
  }

  // One 32 ms window for Whisper: speech starts an utterance (with a little
  // audio from before it, so the first syllable isn't clipped), grows it, and
  // a pause closes it. While it grows it is re-read every PARTIAL_EVERY, when
  // the decoder is free.
  private fun whisperWindow(w: FloatArray, prob: Float, queued: Long) {
    val speech = prob >= (if (inSpeech) VAD_OFF else VAD_ON)
    if (!inSpeech) {
      preroll.addLast(w)
      if (preroll.size > PREROLL_WINDOWS) preroll.removeFirst()
      if (!speech) return
      inSpeech = true
      uttLen = 0
      silence = 0
      sinceDecode = 0
      for (p in preroll) append(p)
      preroll.clear()
      return
    }
    append(w)
    silence = if (speech) 0 else silence + w.size
    sinceDecode += w.size
    if (silence >= END_SILENCE || uttLen + VAD_WINDOW > MAX_UTTERANCE) {
      decode(utterance.copyOf(uttLen), true, queued)
      segment += 1
      inSpeech = false
      uttLen = 0
    } else if (sinceDecode >= PARTIAL_EVERY && !decoding.get()) {
      sinceDecode = 0
      decode(utterance.copyOf(uttLen), false, queued)
    }
  }

  private fun append(w: FloatArray) {
    val k = minOf(w.size, MAX_UTTERANCE - uttLen)
    System.arraycopy(w, 0, utterance, uttLen, k)
    uttLen += k
  }

  private fun decode(samples: FloatArray, final: Boolean, queued: Long) {
    val rec = whisper ?: return
    val lineId = line
    val seg = segment
    if (!final) decoding.set(true)
    asr.execute {
      try {
        val stream = rec.createStream()
        stream.acceptWaveform(samples, SAMPLE_RATE)
        rec.decode(stream)
        val text = rec.getResult(stream).text.trim()
        stream.release()
        if (text.isNotEmpty() || final) emit(lineId, seg, text, final, queued)
      } catch (e: Throwable) {
        sendEvent("onText", mapOf("line" to lineId, "error" to (e.message ?: "decode failed")))
      } finally {
        if (!final) decoding.set(false)
      }
    }
  }

  private fun closeLine() {
    try { vosk?.close() } catch (_: Throwable) {}
    vosk = null
    engine = ""
    segment = 0
    lastPartial = ""
    lastProb = -1f
    windowFill = 0
    preroll.clear()
    uttLen = 0
    inSpeech = false
    try { vad?.reset() } catch (_: Throwable) {}
  }

  private fun releaseModels() {
    try { voskModel?.close() } catch (_: Throwable) {}
    try { whisper?.release() } catch (_: Throwable) {}
    try { vad?.release() } catch (_: Throwable) {}
    voskModel = null
    whisper = null
    whisperLanguage = null
    vad = null
  }

  // latencyMs: from the audio reaching native to its result (queue + decode).
  private fun emit(lineId: Int, seg: Int, text: String, final: Boolean, queued: Long) {
    val latencyMs = ((System.nanoTime() - queued) / 1_000_000).toInt()
    sendEvent("onText", mapOf("line" to lineId, "segment" to seg, "text" to text, "final" to final, "latencyMs" to latencyMs))
  }

  companion object {
    private const val SAMPLE_RATE = 16000
    private const val VAD_WINDOW = 512 // 32 ms, Silero's window at 16 kHz
    // The web VAD's thresholds: speech starts at 0.5 and holds down to 0.35.
    private const val VAD_ON = 0.5f
    private const val VAD_OFF = 0.35f
    private const val PREROLL_WINDOWS = 10 // ~320 ms
    private const val END_SILENCE = SAMPLE_RATE * 6 / 10 // 600 ms closes an utterance
    private const val PARTIAL_EVERY = SAMPLE_RATE * 7 / 10 // re-read the growing utterance every 700 ms
    private const val MAX_UTTERANCE = SAMPLE_RATE * 25 // Whisper reads at most 30 s
  }
}
