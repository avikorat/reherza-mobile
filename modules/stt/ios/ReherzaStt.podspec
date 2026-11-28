require 'digest'
require 'fileutils'

# The native libraries, fetched on first `pod install` (not committed: ~180 MB
# unpacked; only the used code ends up in the app). Each is pinned by SHA-256,
# so a changed or tampered download fails the build instead of shipping.
#  - sherpa-onnx v2.0.2 (Whisper, Silero VAD; ONNX Runtime linked in), the
#    same version the Android build uses.
#  - Vosk, from react-native-vosk 2.2.0, whose package carries the iOS
#    library (Vosk publishes no iOS build of its own).
frameworks = File.join(__dir__, 'Frameworks')
fetch = lambda do |name, url, sha256, unpack|
  dest = File.join(frameworks, name)
  next if File.directory?(dest)
  staging = File.join(frameworks, '.staging')
  archive = File.join(frameworks, '.download')
  FileUtils.rm_rf([staging, archive])
  FileUtils.mkdir_p(staging)
  system('curl', '-fsSL', '--retry', '3', '-o', archive, url) or raise "ReherzaStt: download failed: #{url}"
  actual = Digest::SHA256.file(archive).hexdigest
  raise "ReherzaStt: checksum mismatch for #{url} (got #{actual})" unless actual == sha256
  system(*unpack.call(archive, staging)) or raise "ReherzaStt: unpack failed: #{url}"
  unpacked = Dir.glob(File.join(staging, '**', name)).first or raise "ReherzaStt: #{name} not in #{url}"
  FileUtils.mv(unpacked, dest)
ensure
  FileUtils.rm_rf([staging, archive].compact) if staging
end

fetch.call(
  'SherpaOnnxC.xcframework',
  'https://github.com/k2-fsa/sherpa-onnx/releases/download/xcframework/sherpa-onnx-v2.0.2-ios-shared-onnxruntime-static.xcframework.zip',
  '9518838219e55716bb565df278b3f32093bb1948cc8a508f7b67989350bf9b25',
  ->(archive, to) { ['unzip', '-q', archive, '-d', to] }
)
fetch.call(
  'libvosk.xcframework',
  'https://registry.npmjs.org/react-native-vosk/-/react-native-vosk-2.2.0.tgz',
  '2cde8569f5da2c1505dd0885594b829ef8d8f0ee72d4e3e2df0d86bf856c1db6',
  ->(archive, to) { ['tar', '-xzf', archive, '-C', to, 'package/ios/libvosk.xcframework'] }
)

Pod::Spec.new do |s|
  s.name           = 'ReherzaStt'
  s.version        = '1.0.0'
  s.summary        = 'On-device speech recognition for scenes'
  s.description    = 'Vosk, Whisper and Silero VAD, fed from the app mic'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '*.{swift,h}'
  s.vendored_frameworks = 'Frameworks/SherpaOnnxC.xcframework', 'Frameworks/libvosk.xcframework'
  # libvosk (Kaldi) is C++ and does its math with Accelerate.
  s.frameworks = 'Accelerate'
  s.libraries = 'c++'
  s.swift_version = '5.9'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule',
  }
end
