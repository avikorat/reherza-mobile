import Compression
import Foundation

// A zip reader for the Vosk model archive: stored and deflated entries, read
// from the central directory. iOS has no public unzip API; Apple's
// Compression framework inflates the raw DEFLATE data zip entries hold.
// Rejects what the model archive never uses (zip64, encryption) and any
// entry that would land outside `dest`.
enum Unzip {
  static func extract(_ zipPath: String, to dest: String) throws {
    let data = try Data(contentsOf: URL(fileURLWithPath: zipPath), options: .alwaysMapped)
    let root = URL(fileURLWithPath: dest, isDirectory: true).standardizedFileURL
    let fm = FileManager.default
    try fm.createDirectory(at: root, withIntermediateDirectories: true)
    try data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
      let n = raw.count
      func u16(_ o: Int) throws -> Int {
        guard o >= 0, o + 2 <= n else { throw bad("truncated") }
        return Int(raw[o]) | Int(raw[o + 1]) << 8
      }
      func u32(_ o: Int) throws -> Int {
        guard o >= 0, o + 4 <= n else { throw bad("truncated") }
        return Int(raw[o]) | Int(raw[o + 1]) << 8 | Int(raw[o + 2]) << 16 | Int(raw[o + 3]) << 24
      }
      // End of central directory: the last record, before an optional comment.
      var eocd = -1
      var o = n - 22
      while o >= max(0, n - 22 - 0xFFFF) {
        if try u32(o) == 0x0605_4B50 { eocd = o; break }
        o -= 1
      }
      guard eocd >= 0 else { throw bad("not a zip") }
      let count = try u16(eocd + 10)
      var p = try u32(eocd + 16)
      for _ in 0..<count {
        guard try u32(p) == 0x0201_4B50 else { throw bad("bad central directory") }
        let flags = try u16(p + 8)
        let method = try u16(p + 10)
        let packed = try u32(p + 20)
        let size = try u32(p + 24)
        let nameLen = try u16(p + 28)
        let local = try u32(p + 42)
        guard p + 46 + nameLen <= n else { throw bad("truncated") }
        let name = String(decoding: UnsafeRawBufferPointer(rebasing: raw[(p + 46)..<(p + 46 + nameLen)]), as: UTF8.self)
        p += 46 + nameLen + (try u16(p + 30)) + (try u16(p + 32))
        if flags & 1 != 0 { throw bad("encrypted entry") }
        if packed == 0xFFFF_FFFF || size == 0xFFFF_FFFF || local == 0xFFFF_FFFF { throw bad("zip64 entry") }

        let out = root.appendingPathComponent(name).standardizedFileURL
        guard out.path.hasPrefix(root.path + "/") else { throw bad("bad entry \(name)") }
        if name.hasSuffix("/") {
          try fm.createDirectory(at: out, withIntermediateDirectories: true)
          continue
        }
        guard try u32(local) == 0x0403_4B50 else { throw bad("bad local header") }
        let start = local + 30 + (try u16(local + 26)) + (try u16(local + 28))
        guard start + packed <= n else { throw bad("truncated") }
        let src = UnsafeRawBufferPointer(rebasing: raw[start..<(start + packed)])
        var bytes = Data(count: size)
        switch method {
        case 0:
          guard packed == size else { throw bad("bad size \(name)") }
          bytes = Data(src)
        case 8:
          let written = bytes.withUnsafeMutableBytes { dst -> Int in
            guard size > 0, let d = dst.bindMemory(to: UInt8.self).baseAddress,
                  let s = src.bindMemory(to: UInt8.self).baseAddress else { return 0 }
            return compression_decode_buffer(d, size, s, packed, nil, COMPRESSION_ZLIB)
          }
          guard written == size else { throw bad("inflate failed \(name)") }
        default:
          throw bad("unsupported method \(method)")
        }
        try fm.createDirectory(at: out.deletingLastPathComponent(), withIntermediateDirectories: true)
        try bytes.write(to: out, options: .atomic)
      }
    }
  }

  private static func bad(_ message: String) -> Error {
    SttEngine.Failure(message: "unzip: \(message)")
  }
}
