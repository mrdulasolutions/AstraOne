// Personal Voice authorization and playback belong to the signed host app.
// Never forward a personal voice to a helper process or render it to a file.
#import <AVFAudio/AVFAudio.h>

static NSString *personalStatus() {
#if defined(__x86_64__)
  return @"unsupported";
#endif
  if (@available(macOS 14.0, *)) {
    switch (AVSpeechSynthesizer.personalVoiceAuthorizationStatus) {
      case AVSpeechSynthesisPersonalVoiceAuthorizationStatusAuthorized: return @"authorized";
      case AVSpeechSynthesisPersonalVoiceAuthorizationStatusDenied: return @"denied";
      case AVSpeechSynthesisPersonalVoiceAuthorizationStatusNotDetermined: return @"ask";
      default: break;
    }
  }
  return @"unsupported";
}
static bool isPersonal(AVSpeechSynthesisVoice *voice) {
  if (@available(macOS 14.0, *))
    return (voice.voiceTraits & AVSpeechSynthesisVoiceTraitIsPersonalVoice) != 0;
  return false;
}

static napi_value voiceString(napi_env env, NSString *text) {
  napi_value value;
  napi_create_string_utf8(env, text.UTF8String, NAPI_AUTO_LENGTH, &value);
  return value;
}
static napi_value voiceAccess(napi_env env, napi_callback_info) {
  return voiceString(env, personalStatus());
}
static napi_value requestVoiceAccess(napi_env env, napi_callback_info) {
  if (@available(macOS 14.0, *)) {
    if ([personalStatus() isEqual:@"ask"]) {
      [AVSpeechSynthesizer requestPersonalVoiceAuthorizationWithCompletionHandler:
        ^(AVSpeechSynthesisPersonalVoiceAuthorizationStatus) {
          // The renderer checks the current grant on return from the prompt.
        }];
    }
  }
  return voiceString(env, personalStatus());
}
static napi_value speechVoices(napi_env env, napi_callback_info) {
  @autoreleasepool {
    const bool allowed = [personalStatus() isEqual:@"authorized"];
    napi_value result;
    napi_create_array(env, &result);
    uint32_t index = 0;
    for (AVSpeechSynthesisVoice *voice in AVSpeechSynthesisVoice.speechVoices) {
      const bool personal = isPersonal(voice);
      if ((personal && !allowed) || !voice.identifier.length || !voice.name.length) continue;
      NSString *quality = personal ? @"Personal"
          : voice.quality == AVSpeechSynthesisVoiceQualityPremium ? @"Premium"
          : voice.quality == AVSpeechSynthesisVoiceQualityEnhanced ? @"Enhanced" : @"Standard";
      napi_value row;
      napi_create_object(env, &row);
      napi_set_named_property(env, row, "id", voiceString(env, voice.identifier));
      napi_set_named_property(env, row, "name", voiceString(env, voice.name));
      napi_set_named_property(env, row, "language", voiceString(env, voice.language ?: @""));
      napi_set_named_property(env, row, "quality", voiceString(env, quality));
      napi_set_element(env, result, index++, row);
    }
    return result;
  }
}

// One delegate per utterance. Late callbacks cannot finish the next reply.
// Only the main JS thread touches the current session or calls N-API.
@interface AstraSpeechSession : NSObject <AVSpeechSynthesizerDelegate>
@property(nonatomic, strong) AVSpeechSynthesizer *synth;
@property(atomic, copy) NSString *phase;
@end
@implementation AstraSpeechSession
- (void)speechSynthesizer:(AVSpeechSynthesizer *)s didStartSpeechUtterance:(AVSpeechUtterance *)u {
  self.phase = @"speaking";
}
- (void)speechSynthesizer:(AVSpeechSynthesizer *)s didFinishSpeechUtterance:(AVSpeechUtterance *)u {
  self.phase = @"finished";
}
- (void)speechSynthesizer:(AVSpeechSynthesizer *)s didCancelSpeechUtterance:(AVSpeechUtterance *)u {
  self.phase = @"cancelled";
}
@end

static AstraSpeechSession *currentSpeech;
static void endSpeech() {
  AstraSpeechSession *previous = currentSpeech;
  currentSpeech = nil;
  previous.synth.delegate = nil;
  [previous.synth stopSpeakingAtBoundary:AVSpeechBoundaryImmediate];
}
static napi_value speechStop(napi_env env, napi_callback_info) {
  endSpeech();
  return boolean(env, true);
}
static napi_value speechState(napi_env env, napi_callback_info) {
  return voiceString(env, currentSpeech.phase ?: @"idle");
}
static napi_value speechPlay(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    napi_value args[3];
    size_t count = 3, size = 0;
    char identifier[4096], message[40001];
    int32_t rate;
    napi_get_cb_info(env, info, &count, args, nullptr, nullptr);
    if (count != 3 ||
        napi_get_value_string_utf8(env, args[0], identifier, sizeof(identifier), &size) != napi_ok ||
        size >= sizeof(identifier) - 1 ||
        napi_get_value_string_utf8(env, args[1], message, sizeof(message), &size) != napi_ok ||
        !size || size >= sizeof(message) - 1 ||
        napi_get_value_int32(env, args[2], &rate) != napi_ok)
      return failure(env, "Invalid speech request.");
    endSpeech();
    @try {
      AVSpeechUtterance *utterance =
          [AVSpeechUtterance speechUtteranceWithString:[NSString stringWithUTF8String:message]];
      if (identifier[0]) {
        NSString *key = [NSString stringWithUTF8String:identifier];
        AVSpeechSynthesisVoice *voice = [AVSpeechSynthesisVoice voiceWithIdentifier:key];
        if (!voice || ![voice.identifier isEqual:key] ||
            (isPersonal(voice) && ![personalStatus() isEqual:@"authorized"]))
          return failure(env, "That voice is unavailable. Check Personal Voice access or refresh Mac voices.");
        utterance.voice = voice;
      }
      utterance.rate = rate == 145 ? 0.42f : rate == 220 ? 0.58f : AVSpeechUtteranceDefaultSpeechRate;
      currentSpeech = [AstraSpeechSession new];
      currentSpeech.phase = @"starting";
      currentSpeech.synth = [AVSpeechSynthesizer new];
      currentSpeech.synth.delegate = currentSpeech;
      [currentSpeech.synth speakUtterance:utterance];
      return boolean(env, true);
    } @catch (NSException *exception) {
      endSpeech();
      return failure(env, "macOS could not start this voice.");
    }
  }
}
