// The part of Vosk's C API this module calls. Copyright 2020-2021 Alpha
// Cephei Inc., Apache License 2.0 (vosk-api/src/vosk_api.h). The library
// itself (libvosk.xcframework) is fetched by ReherzaStt.podspec.
#ifndef REHERZA_VOSK_API_H
#define REHERZA_VOSK_API_H

typedef struct VoskModel VoskModel;
typedef struct VoskRecognizer VoskRecognizer;

VoskModel *vosk_model_new(const char *model_path);
void vosk_model_free(VoskModel *model);
VoskRecognizer *vosk_recognizer_new(VoskModel *model, float sample_rate);
VoskRecognizer *vosk_recognizer_new_grm(VoskModel *model, float sample_rate, const char *grammar);
int vosk_recognizer_accept_waveform_s(VoskRecognizer *recognizer, const short *data, int length);
const char *vosk_recognizer_result(VoskRecognizer *recognizer);
const char *vosk_recognizer_partial_result(VoskRecognizer *recognizer);
void vosk_recognizer_free(VoskRecognizer *recognizer);
void vosk_set_log_level(int log_level);

#endif
