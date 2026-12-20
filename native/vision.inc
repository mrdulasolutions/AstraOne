#import <Vision/Vision.h>
#import <CoreML/CoreML.h>

// Called only from the short-lived OCR worker. The buffer is an already shared
// RGBA crop, never a screen handle. Vision uses a top-level, synchronous request
// on this worker and returns normalized boxes with the top left as origin.
static napi_value readVision(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    napi_value args[3], result;
    size_t count = 3, length = 0;
    void *bytes = nullptr;
    uint32_t w = 0, h = 0;
    napi_get_cb_info(env, info, &count, args, nullptr, nullptr);
    if (count != 3 || napi_get_arraybuffer_info(env, args[0], &bytes, &length) != napi_ok ||
        napi_get_value_uint32(env, args[1], &w) != napi_ok ||
        napi_get_value_uint32(env, args[2], &h) != napi_ok ||
        !bytes || !w || !h || w > 4096 || h > 4096 || uint64_t(w) * h > 8388608 ||
        length != size_t(w) * h * 4) {
      napi_throw_range_error(env, nullptr, "Invalid Vision image dimensions.");
      return nullptr;
    }
    @try {
      NSData *pixels = [NSData dataWithBytesNoCopy:bytes length:length freeWhenDone:NO];
      CGDataProviderRef provider = CGDataProviderCreateWithCFData((__bridge CFDataRef)pixels);
      CGColorSpaceRef color = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
      CGImageRef image = CGImageCreate(w, h, 8, 32, w * 4, color,
                                     kCGBitmapByteOrder32Big | kCGImageAlphaLast,
                                     provider, nullptr, false, kCGRenderingIntentDefault);
      CGColorSpaceRelease(color);
      CGDataProviderRelease(provider);
      if (!image) {
        napi_throw_error(env, nullptr, "Cannot decode shared pixels.");
        return nullptr;
      }
      VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithCGImage:image options:@{}];
      CGImageRelease(image);
      VNRecognizeTextRequest *request = [[VNRecognizeTextRequest alloc] init];
      request.recognitionLevel = VNRequestTextRecognitionLevelAccurate;
      request.usesLanguageCorrection = NO; // Interface text includes proper names and identifiers.
      request.automaticallyDetectsLanguage = YES;
      // On-demand text reads cannot wait for cold Neural Engine compilation.
      // Keep recognition accurate and select CPU only where Vision supports it.
      if (@available(macOS 14.0, *)) {
        NSDictionary *stages = [request supportedComputeStageDevicesAndReturnError:nil];
        for (VNComputeStage stage in stages) {
          for (id<MLComputeDeviceProtocol> device in stages[stage]) {
            if ([device isKindOfClass:[MLCPUComputeDevice class]]) {
              [request setComputeDevice:device forComputeStage:stage];
              break;
            }
          }
        }
      } else {
        request.usesCPUOnly = YES;
      }
      NSError *error = nil;
      if (![handler performRequests:@[request] error:&error]) {
        napi_throw_error(env, nullptr, "Apple Vision could not process this region.");
        return nullptr;
      }
      NSMutableArray *rows = [NSMutableArray array];
      for (VNRecognizedTextObservation *observation in request.results) {
        VNRecognizedText *candidate = [observation topCandidates:1].firstObject;
        if (!candidate.string.length || candidate.string.length > 512) continue;
        CGRect box = observation.boundingBox;
        [rows addObject:@{@"label": candidate.string, @"confidence": @(candidate.confidence),
                          @"x": @(CGRectGetMinX(box)), @"y": @(1.0 - CGRectGetMaxY(box)),
                          @"width": @(box.size.width), @"height": @(box.size.height)}];
        if (rows.count == 512) break;
      }
      NSData *json = [NSJSONSerialization dataWithJSONObject:rows options:0 error:nil];
      if (!json || napi_create_string_utf8(env, (const char *)json.bytes, json.length, &result) != napi_ok) {
        napi_throw_error(env, nullptr, "Cannot return Apple Vision observations.");
        return nullptr;
      }
      return result;
    } @catch (NSException *exception) {
      napi_throw_error(env, nullptr, "Apple Vision rejected this region.");
      return nullptr;
    }
  }
}
